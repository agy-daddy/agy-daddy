'use strict';

const { HOST_TOGGLE_CSS, SHADOW_CSS, NATIVE_TOGGLE_SHADOW_CSS, MODAL_SHADOW_CSS, DRAFT_TARGET_SHADOW_CSS, MENU_SHADOW_CSS } = require('./styles');
const { createConversationActionVisibilityController } = require('./conversation-actions');
const { createSideQuestionTracker } = require('./side-question-unread');
const zhCN = require('../locales/zh-CN.json');
const enUS = require('../locales/en.json');

const DEFAULT_ANCHOR_TIMEOUT_MS = 3000;
const HOVER_EXPAND_MS = 600;
const HEALTH_STATE_KEY = 'state:sidebar.health@1';
const DEFAULT_FAST_SYNC_MS = 900;
const DEFAULT_IDLE_SYNC_MS = 10000;
const PENDING_TITLE_TTL_MS = 90_000;
const RECENT_SUBMIT_FAST_SYNC_MS = 15_000;
const NATIVE_MUTATION_DEBOUNCE_MS = 120;
const COMPOSER_BUSY_SETTLE_MS = 60;
const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ICON_CHEVRON_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
const ICON_CUSTOMIZATIONS_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.2l1.1 3.2L12.3 6.5 9.1 7.6 8 10.8 6.9 7.6 3.7 6.5l3.2-1.1L8 2.2z"/><path d="M12.3 10.4l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z"/></svg>';
const ICON_AUTOMATIONS_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.8 2L3.5 9h4.1l-.4 5 5.3-7H8.4l.4-5z"/></svg>';
const ICON_GROUP_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5.5L8 2.5l6 3-6 3-6-3z"/><path d="M2 8.5l6 3 6-3"/><path d="M2 11.5l6 3 6-3"/></svg>';
const ICON_FOLDER_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.25A1.25 1.25 0 0 1 3.25 3h3l1.3 1.5h5.2A1.25 1.25 0 0 1 14 5.75v6A1.25 1.25 0 0 1 12.75 13h-9.5A1.25 1.25 0 0 1 2 11.75v-7.5z"/></svg>';
const ICON_WORKTREE_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="4" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="11.5" cy="6.5" r="1.5"/><path d="M5 5.5v5"/><path d="M5 6.5c0-1 2-1.5 5-1.5"/></svg>';
const ICON_BRANCH_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="3.5" r="1.5"/><circle cx="5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6.5" r="1.5"/><path d="M5 5v6M5 9c0-1.8 5-1 6.5-1"/></svg>';
const ICON_PLUS_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
const ICON_MORE_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="3.5" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="8" cy="12.5" r="1.25"/></svg>';
const ICON_HOME_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7.5L8 2.8l5.5 4.7"/><path d="M4 6.7V13a.8.8 0 0 0 .8.8h6.4a.8.8 0 0 0 .8-.8V6.7"/><path d="M6.6 13.8V9.8h2.8v4"/></svg>';
const ICON_UNREAD_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 7.5v2.75a1.5 1.5 0 0 1-1.5 1.5H5.8l-2.8 2v-9.5A1.5 1.5 0 0 1 4.5 2.75h4.2"/><circle cx="12.25" cy="3.75" r="1.85" fill="currentColor" stroke="none"/></svg>';
const ICON_SPLIT_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.25" y="2.75" width="4.5" height="10.5" rx="1"/><rect x="9.25" y="2.75" width="4.5" height="6.5" rx="1"/><path d="M11.5 11v3M10 12.5h3"/></svg>';
const ICON_REFRESH_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.67"/><path d="M13.5 2.5v2.75h-2.75"/></svg>';
const ICON_NEW_GROUP_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.75" width="5" height="4.5" rx="1"/><rect x="2" y="8.75" width="5" height="4.5" rx="1"/><path d="M9.5 5h4M12 8.75v4.5M9.75 11h4.5"/></svg>';
const ICON_NEW_PROJECT_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.25A1.25 1.25 0 0 1 3.25 3h3l1.3 1.5h5.2A1.25 1.25 0 0 1 14 5.75v2"/><path d="M8.5 13H3.25A1.25 1.25 0 0 1 2 11.75v-7.5"/><path d="M12.25 9.25v4.5M10 11.5h4.5"/></svg>';
const ICON_CLOSE_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const ICON_SETTINGS_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.75v1.3M8 12.95v1.3M3.58 3.58l.92.92M11.5 11.5l.92.92M1.75 8h1.3M12.95 8h1.3M3.58 12.42l.92-.92M11.5 4.5l.92-.92"/></svg>';
const ICON_HOST_SETTINGS_SVG = '<svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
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
const ICON_FORK_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="3.5" r="1.4"/><circle cx="11" cy="3.5" r="1.4"/><circle cx="8" cy="12.5" r="1.4"/><path d="M5 4.9v1.3c0 1.4 3 1.7 3 3.3v1.6M11 4.9v1.3c0 1.4-3 1.7-3 3.3"/></svg>';
const ICON_MOVE_FOLDER_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.25A1.25 1.25 0 0 1 3.25 3h3l1.3 1.5h5.2A1.25 1.25 0 0 1 14 5.75v6A1.25 1.25 0 0 1 12.75 13h-9.5A1.25 1.25 0 0 1 2 11.75v-7.5z"/><path d="M6.5 8.8h3M8.2 7.2l1.6 1.6-1.6 1.6"/></svg>';
const ICON_SIDE_QUESTION_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v4.5a2 2 0 0 0 2 2h7.5"/><path d="M9.75 7.75L12.5 10.5l-2.75 2.75"/></svg>';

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
  ARCHIVE_SESSION_FAILED: 'error.archiveSessionFailed',
  HOST_ARCHIVE_SYNC_FAILED: 'error.archiveSessionFailed',
  SESSION_NOT_FOUND: 'error.sessionNotFound',
  RENAME_SESSION_UNAVAILABLE: 'error.renameSessionFailed',
  INVALID_SESSION_TITLE: 'error.invalidSessionTitle',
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
  INVALID_WORKTREE_NAME: 'error.invalidWorktreeName',
  GIT_WORKTREE_PREPARING: 'error.worktreePreparing',
  GIT_TIMEOUT: 'error.worktreeTimeout',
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
  GIT_WORKTREE_ADD_FAILED: 'error.worktreeAddFailed',
  GIT_WORKTREE_REMOVE_FAILED: 'error.worktreeRemoveFailed',
  GIT_WORKTREE_PRUNE_FAILED: 'error.worktreePruneFailed',
  GIT_WORKTREE_FAILED: 'error.worktreeAddFailed',
  GIT_BRANCH_ALREADY_EXISTS: 'error.worktreeAddFailed',
  APPROVAL_EXPIRED: 'error.approvalExpired',
  GIT_APPROVAL_STALE: 'error.approvalStale',
  GIT_RECOVERY_TOO_LARGE: 'error.recoveryTooLarge',
  APPROVAL_QUEUE_UNAVAILABLE: 'error.approvalQueueUnavailable',
  INVALID_WORKTREE_ACTION: 'error.invalidWorktreeAction',
  INVALID_WORKSPACE_PATH: 'error.invalidWorktreePath',
  INVALID_WORKTREE_ID: 'error.archiveWorktreeFailed',
  CANNOT_ARCHIVE_MAIN_WORKTREE: 'error.cannotArchiveMainWorktree',
  INVALID_ARCHIVE_FLAG: 'error.archiveProjectFailed',
  OPEN_WINDOW_FAILED: 'error.openWindowFailed',
  REVEAL_IN_FINDER_FAILED: 'error.revealInFinderFailed',
  MISSING_REPO_SPEC: 'error.missingRepoSpec',
  INVALID_GITHUB_URL: 'error.invalidGithubUrl',
  GIT_NOT_INSTALLED: 'error.gitNotInstalled',
  AUTH_REQUIRED: 'error.authRequired',
  REPO_NOT_FOUND: 'error.repoNotFound',
  GIT_CLONE_FAILED: 'error.gitCloneFailed',
  TARGET_DIR_EXISTS: 'error.targetDirExists',
  INVALID_DIR_NAME: 'error.invalidDirName',
  INVALID_GDRIVE_SOURCE: 'error.invalidGdriveSource',
  GDRIVE_SOURCE_NOT_FOUND: 'error.gdriveSourceNotFound',
  GDRIVE_UNAVAILABLE: 'error.gdriveUnavailable',
  GDRIVE_PULL_FAILED: 'error.gdrivePullFailed',
  GDRIVE_CLI_FAILED: 'error.gdrivePullFailed',
  JOB_TIMEOUT: 'error.jobTimeout',
  JOB_CANCELLED: 'error.jobCancelled',
  PROVISION_ERROR: 'error.remoteProvisionFailed',
  PROJECT_REGISTER_FAILED: 'error.remoteProvisionFailed',
  FORK_NO_ELIGIBLE_STEP: 'error.forkNoEligibleStep',
  FORK_FAILED: 'error.forkFailed',
  FORK_UNAVAILABLE: 'error.forkFailed'
});

let activeInstance = null;

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isRealSessionTitle(raw, cascadeId = '') {
  const clean = String(raw || '').trim();
  if (!clean) return false;
  if (cascadeId && clean === String(cascadeId).trim()) return false;
  return !UUID_LIKE_RE.test(clean);
}

function resolveSessionDisplayTitle(session, fallbackUntitled = 'Untitled session') {
  if (!session || typeof session !== 'object') return fallbackUntitled;
  const cid = String(session.cascadeId || '').trim();
  const candidates = [
    session.annotations?.title,
    session.title,
    session.summary,
    session.isSwarmWorker ? session.agentName : ''
  ];
  for (const cand of candidates) {
    if (isRealSessionTitle(cand, cid)) {
      return String(cand).trim();
    }
  }
  return cid || fallbackUntitled;
}

function hasRealSessionTitle(session) {
  if (!session || typeof session !== 'object') return false;
  const cid = String(session.cascadeId || '').trim();
  return isRealSessionTitle(session.annotations?.title, cid)
    || isRealSessionTitle(session.title, cid)
    || isRealSessionTitle(session.summary, cid);
}

function formatText(template, vars = {}) {
  let out = String(template || '');
  for (const [k, v] of Object.entries(vars)) {
    out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
  }
  return out;
}

function normalizeLocaleTag(raw) {
  const lang = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!lang) return 'zh-CN';
  if (lang === 'zh' || lang.startsWith('zh-')) return 'zh-CN';
  return 'en';
}

function extractLocaleFromState(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  const obj = isPlainObject(val.value) ? val.value : val;
  if (!isPlainObject(obj)) return '';
  return String(obj.bcp47 || obj.locale || obj.lang || '').trim();
}

function resolveTranslation(locale, key, vars) {
  const lang = normalizeLocaleTag(locale);
  const dict = lang === 'en' ? enUS : zhCN;
  const tpl = dict[key] ?? enUS[key] ?? zhCN[key] ?? key;
  return formatText(tpl, vars);
}

function parseIsoMs(iso) {
  if (typeof iso === 'number' && Number.isFinite(iso)) return iso;
  if (typeof iso !== 'string' || !iso.trim()) return 0;
  const ms = Date.parse(iso.trim());
  return Number.isFinite(ms) ? ms : 0;
}

function isSessionRunningLike(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.isRunning === true || session.notFullyIdle === true) return true;
  return /RUNNING|GENERATING/i.test(String(session.status || ''));
}

function getLatestReplyTimestamp(session) {
  if (!session || typeof session !== 'object') return null;
  if (parseIsoMs(session.lastCompletedTime) > 0) return session.lastCompletedTime;
  if (parseIsoMs(session.lastCompletedAt) > 0) return session.lastCompletedAt;
  if (isSessionRunningLike(session)) {
    return parseIsoMs(session.createdTime) > 0 ? session.createdTime : null;
  }
  if (parseIsoMs(session.lastModifiedTime) > 0) return session.lastModifiedTime;
  if (parseIsoMs(session.createdTime) > 0) return session.createdTime;
  return null;
}

function getLatestReplyMs(session) {
  return parseIsoMs(getLatestReplyTimestamp(session));
}

function formatRelativeTime(iso, locale = 'zh-CN', nowMs = Date.now()) {
  const ms = parseIsoMs(iso);
  if (!ms) return '';
  const lang = normalizeLocaleTag(locale);
  const dict = lang === 'en' ? enUS : zhCN;
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) {
    return dict['time.justNow'] ?? enUS['time.justNow'] ?? zhCN['time.justNow'];
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return formatText(dict['time.minutesAgo'] ?? enUS['time.minutesAgo'] ?? zhCN['time.minutesAgo'], { count: diffMin });
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return formatText(dict['time.hoursAgo'] ?? enUS['time.hoursAgo'] ?? zhCN['time.hoursAgo'], { count: diffHr });
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) {
    return formatText(dict['time.daysAgo'] ?? enUS['time.daysAgo'] ?? zhCN['time.daysAgo'], { count: diffDay });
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

function basenameOfLocalPath(rawPath) {
  const cleaned = String(rawPath || '').trim().replace(/[\\/]+$/, '');
  if (!cleaned) return '';
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

function joinLocalDir(parentDir, childName) {
  const cleanParent = String(parentDir || '').trim().replace(/[\\/]+$/, '');
  const cleanChild = String(childName || '').trim().replace(/^[\\/]+/, '');
  if (!cleanParent) return cleanChild;
  if (!cleanChild) return cleanParent;
  const sep = cleanParent.includes('\\') && !cleanParent.includes('/') ? '\\' : '/';
  return `${cleanParent}${sep}${cleanChild}`;
}

function extractGithubRepoName(spec) {
  const trimmed = String(spec || '').trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!trimmed) return '';
  const parts = trimmed.split(/[/:]/).filter(Boolean);
  return parts[parts.length - 1] || '';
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

const RING_STATUS_PRIORITY = Object.freeze({
  needs_approval: 5,
  running: 4,
  error: 3,
  done: 2,
  idle: 1
});

function getWorktreeGroupRank(wt) {
  if (wt.isMain && !wt.bare) return 0;
  if (wt.status === 'missing' || wt.prunable) return 3;
  if (wt.bare) return 4;
  return 2;
}

function sortWorktreesForView(worktrees = [], sessions = [], opts = {}) {
  const hostWindowWs = opts?.hostWindowWorkspace || '';
  const wtSessionMap = opts?.worktreeSessionsMap instanceof Map ? opts.worktreeSessionsMap : null;
  const pinnedMap = opts?.pinnedWorktrees && typeof opts.pinnedWorktrees === 'object' ? opts.pinnedWorktrees : null;

  const sessionStateByWt = new Map();
  for (const s of sessions) {
    if (!s?.worktreeId) continue;
    const prev = sessionStateByWt.get(s.worktreeId) || { hasSession: false, priority: 1 };
    prev.hasSession = true;
    const sp = s.needsAttention ? 5 : (s.isRunning ? 4 : (s.error ? 3 : (s.unread ? 2 : 1)));
    if (sp > prev.priority) prev.priority = sp;
    sessionStateByWt.set(s.worktreeId, prev);
  }

  const computeSortTier = (wt) => {
    if (wt.bare) return 7;
    if (wt.status === 'missing' || wt.prunable) return 6;
    const isCurWin = Boolean(wt.path && hostWindowWs && isSameWorkspacePath(wt.path, hostWindowWs));
    if ((wt.isMain && !wt.bare) || isCurWin) return 0;
    const hostRec = wtSessionMap ? wtSessionMap.get(normalizePathForCompare(wt.path)) : null;
    const hostPrio = hostRec ? (RING_STATUS_PRIORITY[hostRec.status] || 1) : 1;
    const sessInfo = sessionStateByWt.get(wt.worktreeId);
    const activePrio = Math.max(hostPrio, sessInfo?.priority || 1);
    if (activePrio >= 3) return 1; // needs_approval / running / error
    if (wt.pinned || Boolean(pinnedMap && pinnedMap[wt.worktreeId])) return 2;
    if (sessInfo?.hasSession || (hostRec && hostRec.agentSource && hostRec.agentSource !== 'none')) return 3;
    return 4; // idle with 0 sessions
  };

  return [...worktrees].sort((a, b) => {
    const ta = computeSortTier(a);
    const tb = computeSortTier(b);
    if (ta !== tb) return ta - tb;
    if (ta === 1) {
      const hostRecA = wtSessionMap ? wtSessionMap.get(normalizePathForCompare(a.path)) : null;
      const hostRecB = wtSessionMap ? wtSessionMap.get(normalizePathForCompare(b.path)) : null;
      const pa = Math.max(hostRecA ? (RING_STATUS_PRIORITY[hostRecA.status] || 1) : 1, sessionStateByWt.get(a.worktreeId)?.priority || 1);
      const pb = Math.max(hostRecB ? (RING_STATUS_PRIORITY[hostRecB.status] || 1) : 1, sessionStateByWt.get(b.worktreeId)?.priority || 1);
      if (pa !== pb) return pb - pa;
    }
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

/** @param {import('../../agy-daddy-host/sdk/index.d.ts').AgyRendererContext} ctx */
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

  const t = (key, vars) => resolveTranslation(activeLocale, key, vars);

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

  const ctxAny = /** @type {any} */ (ctx);
  const anchorTimeoutMs = Number.isFinite(Number(ctxAny?._anchorTimeoutMs))
    ? Math.max(10, Number(ctxAny._anchorTimeoutMs))
    : DEFAULT_ANCHOR_TIMEOUT_MS;
  const fastSyncIntervalMs = Number.isFinite(Number(ctxAny?._titlePollIntervalMs))
    ? Math.max(20, Number(ctxAny._titlePollIntervalMs))
    : DEFAULT_FAST_SYNC_MS;
  const idleSyncIntervalMs = Number.isFinite(Number(ctxAny?._idlePollIntervalMs))
    ? Math.max(50, Number(ctxAny._idlePollIntervalMs))
    : DEFAULT_IDLE_SYNC_MS;
  const archiveAnimationMs = Number.isFinite(Number(ctxAny?._archiveAnimationMs))
    ? Math.max(0, Number(ctxAny._archiveAnimationMs))
    : 200;

  let disposed = false;
  let sidebarRootEl = null;
  let hostContainerEl = null;
  let shadowRoot = null;
  let shellEl = null;
  let headerEl = null;
  let headerTitleEl = null;
  let newGrpBtnEl = null;
  let newProjBtnEl = null;
  let searchInputEl = null;
  let navEl = null;
  let customizationsNavBtnEl = null;
  let customizationsNavLabelEl = null;
  let automationsNavBtnEl = null;
  let automationsNavLabelEl = null;
  let contentEl = null;
  let bodyElRef = null;
  let footerEl = null;
  let backToNativeBtnEl = null;
  let enhancedNativeLabelEl = null;
  let enhancedEnhancedLabelEl = null;
  let settingsBtnEl = null;
  let settingsBtnLabelEl = null;
  let sidebarSettingsBtnEl = null;
  let nativeSidebarSettingsBtnEl = null;
  let nativeToggleHostEl = null;
  let nativeToggleShadowRoot = null;
  let enterEnhancedBtnEl = null;
  let nativeNativeLabelEl = null;
  let nativeEnhancedLabelEl = null;
  let measuredNativeFooterHeightPx = null;
  let measuredFooterPadRightPx = null;
  let measuredFooterPadLeftPx = null;
  let measuredFooterBtnPadLeftPx = null;
  let measuredNativeControlTarget = null; // { centerFromRootBottom, rightFromRootRight }
  let footerSyncRafId = null;
  let modalHostEl = null;
  let modalShadowRoot = null;
  let modalJobPollTimer = null;
  let modalSubmitHandler = null;
  let activeModal = null; // null | { kind: 'new-group'|'new-project', ... }
  let menuHostEl = null;
  let menuShadowRoot = null;
  let activeMenuAnchorEl = null;
  let activeMenuRowEl = null;
  let activeMenuEl = null;
  /** @type {Map<string, { wrapEl: any, triggerEl: any, submenuEl: any, stableRect?: any }>} */
  let activeMenuSubmenus = new Map();
  /** @type {Array<{ submenuKey: string, wrapEl: any, triggerEl: any, submenuEl: any }> | null} */
  let collectingMenuSubmenus = null;
  /** @type {{ menuKey: string, menuType: string, anchorEl: any, rowEl: any, depth: number, buildMenu: () => any } | null} */
  let pendingRenderMenuSpec = null;
  let activeMenuStableRect = null;
  /** @type {{ x: number, y: number } | null} */
  let lastMenuPointerPos = null;
  /** @type {{ submenuKey: string, locked: boolean, enteredSubmenu: boolean, anchorPoint: { x: number, y: number }, triangle: any, submenuRect: any } | null} */
  let submenuAimState = null;
  let submenuOpenTimer = null;
  let submenuCloseTimer = null;
  let submenuDwellTimer = null;
  let submenuDwellTarget = null;
  let keptNativeHeaderEl = null;
  let rootChildObserver = null;
  let stopRootDomSub = null;
  let nativeSubtreeObserver = null;
  let activeNavKey = null;
  let isWindowBlurred = Boolean(doc?.hidden);
  const removingWorktrees = new Set();
  let dirtyWorktreeBanner = null; // { worktreeId, repoRoot, path, uncommittedCount, unpushedCount }
  let backgroundTranscriptBanner = null; // { agentSource, sessionId, worktreePath, adapterId, title, isRunning, messages, handoff }
  const dismissedDoneWorktrees = new Set();

  function normalizeFontSize(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 13;
    return Math.min(18, Math.max(11, Math.round(n)));
  }

  function normalizePathFilterList(raw) {
    const items = Array.isArray(raw) ? raw : String(raw || '').split(/[;\r\n]+/);
    const out = [];
    const seen = new Set();
    for (const item of items) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  }

  function sameStringList(a, b) {
    if (a === b) return true;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  let settings = {
    viewMode: ctx?.settings?.get?.()?.viewMode === 'native' ? 'native' : 'enhanced',
    organizeBy: ctx?.settings?.get?.()?.organizeBy === 'status' ? 'status' : 'projects',
    statusFilter: ['unread', 'running', 'waiting', 'idle'].includes(String(ctx?.settings?.get?.()?.statusFilter))
      ? ctx.settings.get().statusFilter
      : 'all',
    worktreeExposureEnabled: ctx?.settings?.get?.()?.worktreeExposureEnabled !== false,
    worktreeExposureMode: ['all', 'active', 'off'].includes(String(ctx?.settings?.get?.()?.worktreeExposureMode || '').toLowerCase())
      ? String(ctx.settings.get().worktreeExposureMode).toLowerCase()
      : 'all',
    autoExpandActiveWorktree: ctx?.settings?.get?.()?.autoExpandActiveWorktree !== false,
    showWorktreePathHint: ctx?.settings?.get?.()?.showWorktreePathHint !== false,
    autoSortByLatestReply: Boolean(ctx?.settings?.get?.()?.autoSortByLatestReply),
    includeCliSessions: Boolean(ctx?.settings?.get?.()?.includeCliSessions),
    showWorktreeSwarmWorkers: ctx?.settings?.get?.()?.showWorktreeSwarmWorkers !== false,
    autoNameWorktrees: Boolean(ctx?.settings?.get?.()?.autoNameWorktrees),
    includeCliTrustedProjects: Boolean(ctx?.settings?.get?.()?.includeCliTrustedProjects),
    cliTrustedProjectsAllowlist: normalizePathFilterList(ctx?.settings?.get?.()?.cliTrustedProjectsAllowlist),
    cliTrustedProjectsBlocklist: normalizePathFilterList(ctx?.settings?.get?.()?.cliTrustedProjectsBlocklist),
    fontSize: normalizeFontSize(ctx?.settings?.get?.()?.fontSize),
    worktreeBasePath: String(ctx?.settings?.get?.()?.worktreeBasePath || '').trim(),
    enableSideQuestionUnread: ctx?.settings?.get?.()?.enableSideQuestionUnread !== false,
    showConversationArchiveButton: ctx?.settings?.get?.()?.showConversationArchiveButton !== false,
    showConversationPinButton: ctx?.settings?.get?.()?.showConversationPinButton !== false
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
    archivedWorktrees: {},
    archivedWorktreeCount: 0,
    defaultSessionPath: '',
    defaultWorktreeRoot: '',
    pcWebUrl: null,
    hostWindowWorkspace: null
  };

  let searchQuery = '';
  let showArchived = false;
  let archivedProjectsExpanded = false;
  let openMenuKey = null;
  let openSubmenuKey = null;
  let customizePopoverOpen = false;
  let customizeBtnEl = null;
  let customizePopoverEl = null;
  let worktreeRefreshInFlight = false;
  let autoNameSyncTimer = null;
  let wtDiscoverySyncTimer = null;
  let lastFocusWtSyncAt = 0;
  let popoverRefreshBtnEl = null;
  let inlineDialog = null; // { kind, ... }
  let guidanceBanner = null; // { cascadeId, worktreePath, windowPath, pcWebUrl }
  let toastBanner = null; // { tone, text, localHideCascadeId? }
  let lastCopiedProjectName = null;
  let lastCopiedText = null;
  let showShortcutBadges = false;
  let cmdHoldConvBadgesEnabled = true;
  let activeSessionId = ctx?.hostDom?.getSessionId?.() || null;
  let lastDomSessionId = activeSessionId;

  // Draft session state machine: never calls StartCascade until first message is submitted
  let draftSeq = 0;
  let draftSession = null; // null | { draftId, status: 'draft'|'committing', projectId, nativeProjectId, parentNativeProjectId, draftPageNativeProjectId, nativeEnvironmentId, nativeEnvironmentName, isLinkedWorktree, nativeProjectSynced, nativeWorktreeSynced, nativeBranchSynced, projectName, worktreeId, worktreePath, workspaceUri, branch, createdAt }
  let draftAttachments = []; // [{ key, mimeType, inlineData, dataUrl, name }]
  let draftPendingReads = [];
  let draftComposerCleanup = null;
  let draftTargetHostEl = null;
  let draftTargetShadowRoot = null;
  let draftSyncSeq = 0;
  let programmaticDraftSyncDepth = 0;
  const draftSyncTimers = new Set();
  const handledDraftEvents = new WeakSet();
  let lastSubmittedComposerText = '';
  let lastSubmittedAtMs = 0;
  const recentSubmittedTexts = [];
  let hasUnsentComposerEdit = false;
  let isProgrammaticComposerMutate = false;
  let composerClearGuardSeq = 0;
  const composerGuardTimers = new Set();

  let isDragging = false;
  let dragState = null; // { targetType, id, containerId, zone, groupId, archived, rootPath, projectName }
  let dragSourceRowEl = null;
  let activeDropRowEl = null;
  let pendingOrgSnapshot = null;
  let hoverExpandTimer = null;
  let hoverExpandTarget = null;
  let anchorTimer = null;
  let bootstrapTimer = null;
  let sessionSyncTimer = null;
  let nativeMutationTimer = null;
  let composerSubmitSyncTimer = null;
  let composerBusySyncTimer = null;
  let composerBusyObserver = null;
  let observedComposerRoot = null;
  let lastComposerBusy = false;
  let recentSubmitFastSyncUntil = 0;
  let bootstrapInFlight = null;
  let pendingFollowUpRefresh = null;
  let bootstrapRequestSeq = 0;
  let latestAppliedBootstrapSeq = 0;
  let bootstrapSettingsEpoch = 0;
  const pendingTitleSessions = new Map(); // cascadeId -> expiresAtMs
  let hasMountedOnce = false;
  let hasRenderedOnce = false;
  let lastBootstrapAt = 0;
  let lastBootstrapFingerprint = '';
  let lastReportedHealthKey = '';
  let lastAutoExpandedSessionKey = '';

  // Map<nodeKey, { collapsed: boolean, pending: boolean, targetRevision: number | null, token: number }>
  const optimisticCollapse = new Map();
  let collapseOpSeq = 0;
  let archiveOpSeq = 0;
  // Map<projectId, { targetArchived: boolean, phase: 'preparing' | 'fading' | 'collapsing', opToken: number, cancelAnim: () => void }>
  const archivingProjectStates = new Map();
  // Map<cascadeId, { targetArchived: boolean, phase: 'preparing' | 'fading' | 'collapsing', opToken: number, cancelAnim: () => void }>
  const archivingSessionStates = new Map();
  // Map<projectId, { targetArchived: boolean, opToken: number, committed: boolean, optimisticGroupId: string | null, prevSnapshot: object }>
  const optimisticArchiveProjects = new Map();
  // Map<cascadeId, { targetArchived: boolean, opToken: number, committed: boolean, prevSnapshot: object }>
  const optimisticArchiveSessions = new Map();
  const recentlyEnteredArchiveKeys = new Set();
  let pulseArchivedProjectsCount = false;
  let pulseArchivedSessionsCount = false;
  let needsPostAnimationFlush = false;
  let deferredOrgSyncTimer = null;
  let deferredOrgSyncMaxRev = 0;
  const archiveAnimationTimers = new Set();
  const archiveAnimationRafs = new Set();
  // Temporary expansion during search, active-worktree focus, or 600ms drag hover (never written to disk)
  const transientExpandedIds = new Set();
  // Temporary expansion for active session's parent worktree/project/group (never written to disk)
  const activeAutoExpandedIds = new Set();
  // User manual collapse overrides for the currently active session
  const manualCollapseOverrides = new Set();

  const disposers = [];

  const conversationActionsCtrl = createConversationActionVisibilityController({
    doc,
    getRootEls: () => [hostContainerEl, sidebarRootEl].filter(Boolean)
  });
  const sideQuestionTracker = createSideQuestionTracker({
    storage: win?.localStorage || globalThis.localStorage || null
  });
  disposers.push(() => {
    conversationActionsCtrl.dispose();
    sideQuestionTracker.clearDomHints(doc);
  });

  function syncConversationActionVisibility() {
    conversationActionsCtrl.sync({
      showArchive: settings.showConversationArchiveButton,
      showPin: settings.showConversationPinButton
    });
  }

  function syncSideQuestionState(sideQuestionsList = null) {
    const list = Array.isArray(sideQuestionsList)
      ? sideQuestionsList
      : (Array.isArray(orgState.sideQuestions) ? orgState.sideQuestions : []);
    const isWindowFocused = !isWindowBlurred && !doc?.hidden;
    const sqChanged = sideQuestionTracker.reconcile(list, {
      enabled: settings.enableSideQuestionUnread,
      activeParentId: activeSessionId,
      isWindowFocused
    });
    const auxRes = sideQuestionTracker.syncAuxPaneHints({
      doc,
      activeParentId: activeSessionId,
      enabled: settings.enableSideQuestionUnread,
      isWindowFocused
    });
    return Boolean(sqChanged?.changed || auxRes?.changed);
  }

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
    if (!el || el.id === 'agy-sidebar-enhanced-root' || el.id === 'agy-sidebar-native-toggle-root') return false;
    if (el.getAttribute?.('data-testid') === 'native-list') return false;
    if (el.querySelector?.('[data-testid="sidebar-navigation-items"], [data-testid="conversation-row-sidebar"], [data-testid="settings-button"], [data-testid="native-list"]')) {
      return false;
    }
    const styleAttr = String(el.getAttribute?.('style') || '');
    const hasDragAttr = /(?:^|;)\s*(?:-webkit-)?app-region\s*:\s*drag\b/i.test(styleAttr);
    let computedAppRegion = '';
    if (!hasDragAttr && typeof win?.getComputedStyle === 'function') {
      try {
        const cs = /** @type {any} */ (win.getComputedStyle(el));
        computedAppRegion = String(cs?.webkitAppRegion || cs?.appRegion || '').trim();
      } catch {}
    }
    const elStyle = /** @type {any} */ (el.style);
    if (hasDragAttr || computedAppRegion === 'drag' || elStyle?.appRegion === 'drag' || elStyle?.webkitAppRegion === 'drag') {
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
      if (hostContainerEl?.style?.setProperty) {
        let spacerHeight = 0;
        try {
          const rect = found.getBoundingClientRect?.();
          if (rect && rect.height > 0) {
            spacerHeight = rect.height;
          } else {
            const styleAttr = String(found.getAttribute?.('style') || '');
            const m = styleAttr.match(/(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/i);
            const raw = m ? Number(m[1]) : Number.parseFloat(found.style?.height || '');
            if (Number.isFinite(raw) && raw > 0) spacerHeight = raw;
          }
        } catch {}
        const externalInset = measureExternalTopOverlayInset(rootEl);
        const residualInset = spacerHeight > 0 ? Math.max(0, Math.ceil(externalInset - spacerHeight)) : 0;
        hostContainerEl.style.setProperty('--agy-sb-top-inset', `${residualInset}px`);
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

  function isCustomFilterActive() {
    return settings.organizeBy !== 'projects' || settings.statusFilter !== 'all';
  }

  function syncCustomizeFilterIndicator() {
    if (!customizeBtnEl) return;
    customizeBtnEl.setAttribute('data-filter-active', isCustomFilterActive() ? 'true' : 'false');
  }

  function setHeaderIconButtonLabel(btn, label) {
    if (!btn) return;
    btn.setAttribute('aria-label', label);
    btn.removeAttribute?.('title');
    const tip = btn.querySelector?.('.agy-sb-tooltip');
    if (tip) {
      tip.textContent = label;
    }
  }

  function clampTooltipPosition(btn) {
    if (!btn || !shellEl) return;
    const tip = btn.querySelector?.('.agy-sb-tooltip');
    if (!tip?.style?.setProperty || !tip.getBoundingClientRect || !shellEl.getBoundingClientRect) return;
    tip.style.setProperty('--agy-sb-tooltip-shift', '0px');
    const shellRect = shellEl.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    if (!shellRect || !tipRect || shellRect.width <= 0 || tipRect.width <= 0) return;
    const pad = 6;
    let shift = 0;
    if (tipRect.left < shellRect.left + pad) {
      shift = (shellRect.left + pad) - tipRect.left;
    } else if (tipRect.right > shellRect.right - pad) {
      shift = (shellRect.right - pad) - tipRect.right;
    }
    if (shift !== 0) {
      tip.style.setProperty('--agy-sb-tooltip-shift', `${Math.round(shift)}px`);
    }
  }

  function buildHeaderIconButton({ action, svg, label, tooltipAlign = 'center' }) {
    const btn = buildIconEl('button', 'agy-sb-btn agy-sb-btn-icon', svg);
    btn.type = 'button';
    btn.setAttribute('data-action', action);
    btn.setAttribute('data-tooltip-align', tooltipAlign);
    const tip = buildEl('span', 'agy-sb-tooltip', label);
    tip.setAttribute('role', 'tooltip');
    btn.appendChild(tip);
    setHeaderIconButtonLabel(btn, label);
    btn.addEventListener('mouseenter', () => clampTooltipPosition(btn));
    btn.addEventListener('focus', () => clampTooltipPosition(btn));
    return btn;
  }

  function syncHeaderLocale() {
    if (shellEl) {
      shellEl.setAttribute('aria-label', t('aria.sidebar'));
    }
    if (headerTitleEl) {
      headerTitleEl.textContent = t('header.title');
    }
    if (newGrpBtnEl) {
      setHeaderIconButtonLabel(newGrpBtnEl, t('action.newGroup'));
    }
    if (newProjBtnEl) {
      setHeaderIconButtonLabel(newProjBtnEl, t('action.newProject'));
    }
    if (customizeBtnEl) {
      setHeaderIconButtonLabel(customizeBtnEl, t('customize.title'));
    }
    if (searchInputEl) {
      searchInputEl.placeholder = t('search.placeholder');
      searchInputEl.setAttribute('aria-label', t('aria.search'));
    }
    if (customizationsNavLabelEl) {
      customizationsNavLabelEl.textContent = t('nav.customizations');
    }
    if (customizationsNavBtnEl) {
      customizationsNavBtnEl.setAttribute('aria-label', t('nav.customizations'));
      customizationsNavBtnEl.setAttribute('title', t('nav.customizations'));
    }
    if (automationsNavLabelEl) {
      automationsNavLabelEl.textContent = t('nav.automations');
    }
    if (automationsNavBtnEl) {
      automationsNavBtnEl.setAttribute('aria-label', t('nav.automations'));
      automationsNavBtnEl.setAttribute('title', t('nav.automations'));
    }
    if (backToNativeBtnEl) {
      backToNativeBtnEl.setAttribute('aria-label', t('action.switchToNative'));
      backToNativeBtnEl.setAttribute('title', t('action.switchToNative'));
    }
    if (enhancedNativeLabelEl) {
      enhancedNativeLabelEl.textContent = t('mode.native');
    }
    if (enhancedEnhancedLabelEl) {
      enhancedEnhancedLabelEl.textContent = t('mode.enhanced');
    }
    if (enterEnhancedBtnEl) {
      enterEnhancedBtnEl.setAttribute('aria-label', t('action.switchToEnhanced'));
      enterEnhancedBtnEl.setAttribute('title', t('action.switchToEnhanced'));
    }
    if (nativeNativeLabelEl) {
      nativeNativeLabelEl.textContent = t('mode.native');
    }
    if (nativeEnhancedLabelEl) {
      nativeEnhancedLabelEl.textContent = t('mode.enhanced');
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
    if (nativeSidebarSettingsBtnEl) {
      nativeSidebarSettingsBtnEl.setAttribute('title', t('action.sidebarSettings'));
      nativeSidebarSettingsBtnEl.setAttribute('aria-label', t('action.sidebarSettings'));
    }
  }

  function cancelFooterSyncRaf() {
    if (footerSyncRafId !== null) {
      try { win?.cancelAnimationFrame?.(footerSyncRafId); } catch {}
      footerSyncRafId = null;
    }
  }

  function findNativeSettingsButtonEl() {
    const anchorEl = ctx?.anchors?.query?.('settings.openTrigger');
    return findNativeSettingsButtonElement({
      doc,
      sidebarRootEl,
      hostContainerEl,
      nativeToggleHostEl,
      anchorEl
    });
  }

  function applyMeasuredFooterHeight() {
    if (!hostContainerEl?.style?.setProperty) return;
    if (Number.isFinite(measuredNativeFooterHeightPx) && measuredNativeFooterHeightPx >= 32) {
      hostContainerEl.style.setProperty('--agy-sb-footer-height', `${measuredNativeFooterHeightPx}px`);
    }
    if (Number.isFinite(measuredFooterPadRightPx) && measuredFooterPadRightPx >= 0) {
      hostContainerEl.style.setProperty('--agy-sb-footer-pad-right', `${measuredFooterPadRightPx}px`);
    }
    if (Number.isFinite(measuredFooterPadLeftPx) && measuredFooterPadLeftPx >= 0) {
      hostContainerEl.style.setProperty('--agy-sb-footer-pad-left', `${measuredFooterPadLeftPx}px`);
    }
    if (Number.isFinite(measuredFooterBtnPadLeftPx) && measuredFooterBtnPadLeftPx >= 0) {
      hostContainerEl.style.setProperty('--agy-sb-footer-btn-pad-left', `${measuredFooterBtnPadLeftPx}px`);
    }
  }

  function reconcileEnhancedFooterRect() {
    if (disposed || !sidebarRootEl || !hostContainerEl || !footerEl || !measuredNativeControlTarget) return;
    if (settings.viewMode !== 'enhanced' || hostContainerEl.hidden) return;
    try {
      const rootRect = sidebarRootEl.getBoundingClientRect?.();
      const footerRect = footerEl.getBoundingClientRect?.();
      const switchGroupEl = footerEl.querySelector?.('.agy-sb-view-switch-group');
      const switchRect = switchGroupEl?.getBoundingClientRect?.();
      if (!rootRect || rootRect.height <= 0 || !footerRect || footerRect.height <= 0 || !switchRect || switchRect.height <= 0) {
        return;
      }
      const curCenterFromRootBottom = rootRect.bottom - (switchRect.top + switchRect.height / 2);
      const deltaY = measuredNativeControlTarget.centerFromRootBottom - curCenterFromRootBottom;
      if (Number.isFinite(deltaY) && Math.abs(deltaY) >= 0.5) {
        const curH = Number.isFinite(measuredNativeFooterHeightPx) ? measuredNativeFooterHeightPx : footerRect.height;
        const nextH = Math.max(32, Math.min(96, Math.round(curH + deltaY * 2)));
        if (nextH !== measuredNativeFooterHeightPx) {
          measuredNativeFooterHeightPx = nextH;
          hostContainerEl.style?.setProperty?.('--agy-sb-footer-height', `${nextH}px`);
        }
      }
      const curRightFromRootRight = rootRect.right - switchRect.right;
      const deltaX = measuredNativeControlTarget.rightFromRootRight - curRightFromRootRight;
      if (Number.isFinite(deltaX) && Math.abs(deltaX) >= 0.5) {
        const curPadR = Number.isFinite(measuredFooterPadRightPx)
          ? measuredFooterPadRightPx
          : (Number.parseFloat(win?.getComputedStyle?.(footerEl)?.paddingRight) || 12);
        const nextPadR = Math.max(0, Math.min(36, Math.round(curPadR + deltaX)));
        if (nextPadR !== measuredFooterPadRightPx) {
          measuredFooterPadRightPx = nextPadR;
          hostContainerEl.style?.setProperty?.('--agy-sb-footer-pad-right', `${nextPadR}px`);
        }
      }
    } catch {}
  }

  function syncNativeTogglePosition() {
    const controlHeight = 24;
    let bottomPx = 12;
    let rightPx = 12;
    try {
      const rootRect = sidebarRootEl?.getBoundingClientRect?.();
      const rootCs = (sidebarRootEl && typeof win?.getComputedStyle === 'function')
        ? win.getComputedStyle(sidebarRootEl)
        : null;
      const rootBorderBottom = Number.parseFloat(rootCs?.borderBottomWidth) || 0;
      const rootBorderRight = Number.parseFloat(rootCs?.borderRightWidth) || 0;
      const rootBorderLeft = Number.parseFloat(rootCs?.borderLeftWidth) || 0;
      const rootPadBottom = Number.parseFloat(rootCs?.paddingBottom) || 0;
      const rootPadRight = Number.parseFloat(rootCs?.paddingRight) || 0;
      const rootPadLeft = Number.parseFloat(rootCs?.paddingLeft) || 0;
      const padEdgeBottom = rootRect ? (rootRect.bottom - rootBorderBottom) : 0;
      const contentEdgeBottom = padEdgeBottom - rootPadBottom;
      const contentEdgeLeft = rootRect ? (rootRect.left + rootBorderLeft + rootPadLeft) : 0;
      rightPx = Math.max(12, Math.round(rootPadRight));

      const nativeSettingsBtn = findNativeSettingsButtonEl();
      const settingsRect = nativeSettingsBtn?.getBoundingClientRect?.();
      if (
        rootRect && rootRect.height > 0
        && settingsRect && settingsRect.height > 0
        && settingsRect.bottom <= rootRect.bottom + 8
        && settingsRect.top >= rootRect.bottom - 120
      ) {
        const settingsCenterY = settingsRect.top + settingsRect.height / 2;
        const centerFromPadBottom = padEdgeBottom - settingsCenterY;
        const centeredBottom = Math.round(centerFromPadBottom - controlHeight / 2);
        if (centeredBottom >= 4 && centeredBottom <= 64) {
          bottomPx = centeredBottom;
        }
        const actualControlCenterY = padEdgeBottom - (bottomPx + controlHeight / 2);
        measuredNativeControlTarget = {
          centerFromRootBottom: rootRect.bottom - actualControlCenterY,
          rightFromRootRight: rootBorderRight + rightPx
        };

        const enhancedCenterFromBottom = contentEdgeBottom - actualControlCenterY;
        const computedFooterH = Math.round(enhancedCenterFromBottom * 2) + 1;
        if (computedFooterH >= 32 && computedFooterH <= 96) {
          measuredNativeFooterHeightPx = computedFooterH;
        }
        measuredFooterPadRightPx = Math.max(0, Math.round(rightPx - rootPadRight));

        const btnOffsetLeft = Math.round(settingsRect.left - contentEdgeLeft);
        if (btnOffsetLeft >= 0 && btnOffsetLeft <= 32) {
          measuredFooterPadLeftPx = btnOffsetLeft;
        }
        if (nativeSettingsBtn && typeof win?.getComputedStyle === 'function') {
          const btnCs = win.getComputedStyle(nativeSettingsBtn);
          const btnPadL = Number.parseFloat(btnCs?.paddingLeft);
          if (Number.isFinite(btnPadL) && btnPadL >= 0 && btnPadL <= 24) {
            measuredFooterBtnPadLeftPx = Math.round(btnPadL);
          }
        }
        applyMeasuredFooterHeight();
      }
    } catch {}
    if (nativeToggleHostEl?.style?.setProperty) {
      nativeToggleHostEl.style.setProperty('--agy-sb-native-toggle-bottom', `${bottomPx}px`);
      nativeToggleHostEl.style.setProperty('--agy-sb-native-toggle-right', `${rightPx}px`);
    }
  }

  function scheduleFooterGeometrySync(mode) {
    cancelFooterSyncRaf();
    if (typeof win?.requestAnimationFrame !== 'function') return;
    footerSyncRafId = win.requestAnimationFrame(() => {
      footerSyncRafId = null;
      if (disposed || !sidebarRootEl) return;
      if (mode === 'native' && settings.viewMode === 'native') {
        syncNativeTogglePosition();
        try {
          const rootRect = sidebarRootEl.getBoundingClientRect?.();
          const nativeControlsEl = nativeToggleShadowRoot?.querySelector?.('.agy-sb-view-switch-group');
          const ctrlRect = nativeControlsEl?.getBoundingClientRect?.();
          if (rootRect && rootRect.height > 0 && ctrlRect && ctrlRect.height > 0) {
            measuredNativeControlTarget = {
              centerFromRootBottom: rootRect.bottom - (ctrlRect.top + ctrlRect.height / 2),
              rightFromRootRight: rootRect.right - ctrlRect.right
            };
          }
        } catch {}
      } else if (mode === 'enhanced' && settings.viewMode === 'enhanced') {
        applyMeasuredFooterHeight();
        reconcileEnhancedFooterRect();
      }
    });
  }

  function applyVisibilityMode() {
    const degraded = healthStatus === 'degraded';
    const showEnhanced = Boolean(sidebarRootEl && settings.viewMode === 'enhanced' && !degraded);
    const showNativeToggle = Boolean(sidebarRootEl && settings.viewMode === 'native' && !degraded);
    syncNativeHeaderSpacer(sidebarRootEl, showEnhanced);
    if (sidebarRootEl) {
      sidebarRootEl.setAttribute?.('data-agy-sidebar-host', '1');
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
    if (!showEnhanced && openMenuKey) {
      dismissOpenMenusInDom();
    }
    if (nativeToggleHostEl) {
      nativeToggleHostEl.hidden = !showNativeToggle;
      if (nativeToggleHostEl.style?.setProperty) {
        nativeToggleHostEl.style.setProperty('display', showNativeToggle ? 'inline-flex' : 'none');
      }
      if (showNativeToggle) {
        syncNativeTogglePosition();
        scheduleFooterGeometrySync('native');
      }
    }
    if (showEnhanced) {
      applyMeasuredFooterHeight();
      scheduleFooterGeometrySync('enhanced');
    }
    scheduleSessionSyncPoll();
  }

  async function setViewMode(nextMode) {
    const cleanMode = nextMode === 'native' ? 'native' : 'enhanced';
    const prevMode = settings.viewMode;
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
    if (cleanMode === 'enhanced' && prevMode !== 'enhanced') {
      void refreshBootstrap({ force: true });
    }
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

  function getProjectCollapseKeys(projectOrId) {
    const keys = [];
    const pushKey = (k) => {
      const ck = typeof k === 'string' ? k.trim() : '';
      if (ck && !keys.includes(ck)) keys.push(ck);
    };
    const proj = typeof projectOrId === 'string'
      ? orgState.projects.find((p) => p.id === projectOrId)
      : projectOrId;
    if (typeof projectOrId === 'string') pushKey(projectOrId);
    if (proj) {
      pushKey(proj.id);
      if (Array.isArray(proj.aliases)) {
        for (const al of proj.aliases) pushKey(al);
      }
      if (Array.isArray(proj.mergedProjectIds)) {
        for (const mid of proj.mergedProjectIds) pushKey(mid);
      }
    }
    return keys;
  }

  function getPersistedCollapsed(nodeType, id) {
    const optKey = `${nodeType}:${id}`;
    if (optimisticCollapse.has(optKey)) {
      const entry = optimisticCollapse.get(optKey);
      if (entry.pending || (entry.targetRevision !== null && orgState.revision < entry.targetRevision)) {
        return entry.collapsed;
      }
      optimisticCollapse.delete(optKey);
    }
    if (nodeType === 'group') {
      const g = orgState.groups.find((x) => x.id === id);
      return Boolean(g?.collapsed);
    }
    if (nodeType === 'project') {
      const collapsedProjects = orgState.collapsedNodes?.projects || {};
      if (collapsedProjects[id]) return true;
      const proj = orgState.projects.find((p) => p.id === id);
      if (proj?.collapsed) return true;
      if (proj) {
        const allKeys = getProjectCollapseKeys(proj);
        if (allKeys.some((k) => Boolean(collapsedProjects[k]))) return true;
      }
      return false;
    }
    if (nodeType === 'worktree') {
      if (orgState.collapsedNodes?.worktrees?.[id]) return true;
      for (const p of orgState.projects) {
        if (!Array.isArray(p.worktrees)) continue;
        const wt = p.worktrees.find((w) => w.worktreeId === id);
        if (wt) return Boolean(wt.collapsed);
      }
      return false;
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
    const collapsedProjKeys = Object.keys(data?.collapsedNodes?.projects || {}).filter((k) => data.collapsedNodes.projects[k]).sort().join(',');
    const collapsedWtKeys = Object.keys(data?.collapsedNodes?.worktrees || {}).filter((k) => data.collapsedNodes.worktrees[k]).sort().join(',');
    const sessionSig = sessions
      .map((s) => `${s.cascadeId || ''}:${s.status || ''}:${s.isRunning ? 1 : 0}:${s.notFullyIdle ? 1 : 0}:${resolveSessionDisplayTitle(s, '')}:${s.title || ''}:${s.summary || ''}:${s.lastModifiedTime || ''}:${s.lastCompletedTime || ''}:${s.lastCompletedAt || ''}:${s.createdTime || ''}:${s.unread ? 1 : 0}:${s.needsAttention ? 1 : 0}:${s.pinned ? 1 : 0}:${s.archived ? 1 : 0}:${s.isCli ? 1 : 0}:${s.isSwarmWorker ? 1 : 0}:${s.agentName || ''}`)
      .join('|');
    const groupSig = groups.map((g) => `${g.id || ''}:${g.name || ''}:${g.icon || ''}:${g.pinned ? 1 : 0}:${g.collapsed ? 1 : 0}`).join(',');
    const projectSig = projects.map((p) => {
      const wts = Array.isArray(p.worktrees) ? p.worktrees : [];
      const archWtCount = wts.filter((w) => w.archived).length;
      const wtNameSig = wts
        .filter((w) => w?.customName)
        .map((w) => `${w.worktreeId}=${w.customName}:${w.customNameSource || ''}`)
        .join(';');
      return `${p.id || ''}:${p.name || ''}:${p.icon || ''}:${p.pinned ? 1 : 0}:${p.archived ? 1 : 0}:${p.collapsed ? 1 : 0}:${archWtCount}:${wtNameSig}`;
    }).join(',');
    const sideQuestions = Array.isArray(data?.sideQuestions) ? data.sideQuestions : [];
    const sqSig = sideQuestions
      .map((sq) => `${sq.cascadeId || ''}:${sq.parentConversationId || ''}:${sq.status || ''}:${sq.isRunning ? 1 : 0}:${sq.stepCount || 0}:${sq.lastCompletedTime || ''}`)
      .join('|');
    const wtSessSig = (Array.isArray(data?.worktreeSessions) ? data.worktreeSessions : [])
      .filter((w) => w && (w.preparing || w.prepareError))
      .map((w) => `${w.id || w.worktreePath || ''}:${w.preparing ? 1 : 0}:${w.preparePercent ?? ''}:${w.prepareError || ''}`)
      .join('|');
    return `${rev}#${collapsedProjKeys}#${collapsedWtKeys}#${groupSig}#${projectSig}#${Number(data?.archivedCount || 0)}#${Number(data?.archivedProjectCount || 0)}#${Number(data?.archivedWorktreeCount || 0)}#${data?.pcWebUrl || ''}#${data?.hostWindowWorkspace || ''}#${sessionSig}#${sqSig}#${wtSessSig}`;
  }

  function prunePendingTitleSessions(sessions = []) {
    const now = Date.now();
    const byId = new Map((Array.isArray(sessions) ? sessions : []).map((s) => [s.cascadeId, s]));
    for (const [cid, expiresAt] of Array.from(pendingTitleSessions.entries())) {
      const matched = byId.get(cid);
      if (expiresAt <= now || (matched && hasRealSessionTitle(matched))) {
        pendingTitleSessions.delete(cid);
      }
    }
  }

  function needsFastSessionSync() {
    const now = Date.now();
    if (lastComposerBusy || now < recentSubmitFastSyncUntil) {
      return true;
    }
    for (const [cid, expiresAt] of Array.from(pendingTitleSessions.entries())) {
      if (expiresAt <= now) {
        pendingTitleSessions.delete(cid);
      } else {
        return true;
      }
    }
    if (Array.isArray(orgState.sideQuestions) && orgState.sideQuestions.some((sq) => sq.isRunning)) {
      return true;
    }
    return orgState.sessions.some((s) => !s.archived && (s.isRunning || (!s.fromCliDb && !hasRealSessionTitle(s))));
  }

  function clearSessionSyncPoll() {
    if (sessionSyncTimer) {
      clearTimeout(sessionSyncTimer);
      sessionSyncTimer = null;
    }
  }

  function scheduleSessionSyncPoll() {
    clearSessionSyncPoll();
    if (disposed || !sidebarRootEl || settings.viewMode !== 'enhanced' || healthStatus === 'degraded') {
      return;
    }
    const fastMode = needsFastSessionSync();
    const delayMs = fastMode ? fastSyncIntervalMs : idleSyncIntervalMs;
    sessionSyncTimer = setTimeout(() => {
      sessionSyncTimer = null;
      if (disposed || !sidebarRootEl || settings.viewMode !== 'enhanced' || healthStatus === 'degraded') {
        return;
      }
      if (isDragging || doc?.visibilityState === 'hidden') {
        scheduleSessionSyncPoll();
        return;
      }
      void refreshBootstrap(fastMode ? { skipWorktrees: true } : {}).finally(() => {
        scheduleSessionSyncPoll();
      });
    }, delayMs);
    sessionSyncTimer.unref?.();
  }

  function refreshRelativeTimeLabels(nowMs = Date.now()) {
    if (disposed || !shadowRoot) return;
    const nodes = shadowRoot.querySelectorAll('[data-timestamp]');
    for (const el of nodes) {
      const role = el.getAttribute('data-role');
      if (role !== 'session-time' && role !== 'worktree-time') continue;
      const ts = el.getAttribute('data-timestamp');
      if (!ts) continue;
      const nextLabel = formatRelativeTime(ts, activeLocale, nowMs);
      if (nextLabel && el.textContent !== nextLabel) {
        el.textContent = nextLabel;
      }
    }
  }

  function applyBootstrapPayload(data) {
    if (!data || data.ok === false) return;
    if (isDragging || hasActiveExitAnimations()) {
      pendingOrgSnapshot = data;
      return;
    }
    const incomingRev = Number(data.revision || 0);
    const isStaleOrgRevision = orgState.revision > 0 && incomingRev > 0 && incomingRev < orgState.revision;

    if (!isStaleOrgRevision) {
      for (const [k, entry] of Array.from(optimisticCollapse.entries())) {
        if (!entry.pending && entry.targetRevision !== null && incomingRev >= entry.targetRevision) {
          optimisticCollapse.delete(k);
        }
      }
    }

    const curSessionsById = isStaleOrgRevision
      ? new Map(orgState.sessions.map((s) => [s.cascadeId, s]))
      : null;
    const nextOrgPayload = isStaleOrgRevision
      ? {
          ...orgState,
          sessions: Array.isArray(data.sessions)
            ? data.sessions.map((s) => {
                const cur = curSessionsById.get(s?.cascadeId);
                if (!cur) return s;
                const merged = { ...s, archived: Boolean(cur.archived), pinned: Boolean(cur.pinned) };
                if (cur.archivedAt) merged.archivedAt = cur.archivedAt;
                else delete merged.archivedAt;
                return merged;
              })
            : orgState.sessions,
          pcWebUrl: data.pcWebUrl !== undefined ? data.pcWebUrl : orgState.pcWebUrl,
          hostWindowWorkspace: data.hostWindowWorkspace !== undefined ? data.hostWindowWorkspace : orgState.hostWindowWorkspace
        }
      : {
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
          archivedProjectCount: Number(data.archivedProjectCount || 0),
          archivedWorktrees: data.archivedWorktrees || {},
          archivedWorktreeCount: Number(data.archivedWorktreeCount || 0)
        };

    overlayOptimisticArchives(nextOrgPayload);

    const nextFingerprint = computeBootstrapFingerprint(nextOrgPayload);
    orgState = nextOrgPayload;
    prunePendingTitleSessions(orgState.sessions);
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
    if (data.autoNamePending && !disposed) {
      if (autoNameSyncTimer) clearTimeout(autoNameSyncTimer);
      autoNameSyncTimer = setTimeout(() => {
        autoNameSyncTimer = null;
        if (!disposed) {
          void refreshBootstrap({ orgOnly: true, followUp: true });
        }
      }, 250);
    } else if (autoNameSyncTimer) {
      clearTimeout(autoNameSyncTimer);
      autoNameSyncTimer = null;
    }
    if (data.worktreeDiscoveryPending && !disposed) {
      if (wtDiscoverySyncTimer) clearTimeout(wtDiscoverySyncTimer);
      wtDiscoverySyncTimer = setTimeout(() => {
        wtDiscoverySyncTimer = null;
        if (!disposed) {
          void refreshBootstrap({ orgOnly: true, followUp: true });
        }
      }, 300);
    } else if (wtDiscoverySyncTimer) {
      clearTimeout(wtDiscoverySyncTimer);
      wtDiscoverySyncTimer = null;
    }
    syncAutoExpandActiveWorktree();
    const sqUiChanged = syncSideQuestionState(nextOrgPayload.sideQuestions);
    scheduleSessionSyncPoll();
    if (hasRenderedOnce && !recoveredFromBridge && !activeChanged && !sqUiChanged && nextFingerprint === lastBootstrapFingerprint) {
      refreshRelativeTimeLabels();
      return;
    }
    lastBootstrapFingerprint = nextFingerprint;
    render();
  }

  async function refreshBootstrap(opts = {}) {
    if (disposed) return null;
    if (bootstrapInFlight && !opts.refreshWorktrees && !opts.force) {
      if (opts.followUp) {
        pendingFollowUpRefresh = pendingFollowUpRefresh
          ? {
              skipWorktrees: Boolean(pendingFollowUpRefresh.skipWorktrees && opts.skipWorktrees),
              orgOnly: Boolean(pendingFollowUpRefresh.orgOnly && opts.orgOnly),
              ...(opts.hostWindowWorkspace ? { hostWindowWorkspace: opts.hostWindowWorkspace } : (pendingFollowUpRefresh.hostWindowWorkspace ? { hostWindowWorkspace: pendingFollowUpRefresh.hostWindowWorkspace } : {}))
            }
          : {
              skipWorktrees: Boolean(opts.skipWorktrees),
              orgOnly: Boolean(opts.orgOnly),
              ...(opts.hostWindowWorkspace ? { hostWindowWorkspace: opts.hostWindowWorkspace } : {})
            };
      }
      return bootstrapInFlight;
    }
    const reqSeq = ++bootstrapRequestSeq;
    const reqEpoch = bootstrapSettingsEpoch;
    const reqIncludeCliSessions = settings.includeCliSessions;
    const reqShowWorktreeSwarmWorkers = settings.showWorktreeSwarmWorkers;
    const reqAutoNameWorktrees = settings.autoNameWorktrees;
    const reqIncludeCliTrustedProjects = settings.includeCliTrustedProjects;
    const reqCliTrustedProjectsAllowlist = settings.cliTrustedProjectsAllowlist;
    const reqCliTrustedProjectsBlocklist = settings.cliTrustedProjectsBlocklist;
    const isStaleResponse = () => (
      disposed
      || reqEpoch !== bootstrapSettingsEpoch
      || reqSeq < latestAppliedBootstrapSeq
      || reqIncludeCliSessions !== settings.includeCliSessions
      || reqShowWorktreeSwarmWorkers !== settings.showWorktreeSwarmWorkers
      || reqAutoNameWorktrees !== settings.autoNameWorktrees
      || reqIncludeCliTrustedProjects !== settings.includeCliTrustedProjects
      || !sameStringList(reqCliTrustedProjectsAllowlist, settings.cliTrustedProjectsAllowlist)
      || !sameStringList(reqCliTrustedProjectsBlocklist, settings.cliTrustedProjectsBlocklist)
    );
    const task = (async () => {
      try {
        const res = await (/** @type {any} */ (ctx.bridge)).post('/bootstrap', {
          includeArchived: showArchived,
          includeCliSessions: reqIncludeCliSessions,
          showWorktreeSwarmWorkers: reqShowWorktreeSwarmWorkers,
          autoNameWorktrees: reqAutoNameWorktrees,
          includeCliTrustedProjects: reqIncludeCliTrustedProjects,
          cliTrustedProjectsAllowlist: reqCliTrustedProjectsAllowlist,
          cliTrustedProjectsBlocklist: reqCliTrustedProjectsBlocklist,
          refreshWorktrees: Boolean(opts.refreshWorktrees),
          ...(opts.skipWorktrees && !opts.refreshWorktrees ? { skipWorktrees: true } : {}),
          ...(opts.orgOnly ? { orgOnly: true } : {}),
          ...(opts.hostWindowWorkspace ? { hostWindowWorkspace: opts.hostWindowWorkspace } : {})
        });
        if (isStaleResponse()) {
          return null;
        }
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
        latestAppliedBootstrapSeq = reqSeq;
        applyBootstrapPayload(res);
        return res;
      } catch {
        if (isStaleResponse()) {
          return null;
        }
        setHealth('degraded', 'BRIDGE_UNAVAILABLE');
        applyVisibilityMode();
        return null;
      } finally {
        if (bootstrapInFlight === task) {
          bootstrapInFlight = null;
          if (pendingFollowUpRefresh && !disposed) {
            const nextOpts = pendingFollowUpRefresh;
            pendingFollowUpRefresh = null;
            void refreshBootstrap(nextOpts);
          }
        }
      }
    })();
    bootstrapInFlight = task;
    return task;
  }

  async function toggleCollapse(nodeType, id, opts = {}) {
    const key = `${nodeType}:${id}`;
    const proj = nodeType === 'project' ? orgState.projects.find((p) => p.id === id) : null;
    const curExpanded = typeof opts.currentExpanded === 'boolean'
      ? opts.currentExpanded
      : isNodeExpanded(nodeType, id);
    const nextCollapsed = curExpanded;
    const hadManualOverride = manualCollapseOverrides.has(key);
    const opToken = ++collapseOpSeq;

    if (nextCollapsed) {
      transientExpandedIds.delete(key);
      activeAutoExpandedIds.delete(key);
      manualCollapseOverrides.add(key);
    } else {
      manualCollapseOverrides.delete(key);
    }
    optimisticCollapse.set(key, {
      collapsed: nextCollapsed,
      pending: true,
      targetRevision: null,
      token: opToken
    });
    render();

    const payload = {
      nodeType,
      id,
      collapsed: nextCollapsed
    };
    if (nodeType === 'project' && proj) {
      if (proj.rootPath) payload.rootPath = proj.rootPath;
      if (proj.uri) payload.workspaceUri = proj.uri;
      const aliasIds = getProjectCollapseKeys(proj).filter((k) => k !== id);
      if (aliasIds.length > 0) payload.aliasIds = aliasIds;
    }

    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/org/collapse', payload);
      const curOpt = optimisticCollapse.get(key);
      if (curOpt && curOpt.token !== opToken) {
        return res;
      }
      if (res?.ok) {
        const nextRev = Number(res.revision || 0);
        if (nextRev > orgState.revision) {
          orgState.revision = nextRev;
        }
        if (res.collapsedNodes && typeof res.collapsedNodes === 'object') {
          const nextProjectsMap = { ...(res.collapsedNodes.projects || {}) };
          const nextWorktreesMap = { ...(res.collapsedNodes.worktrees || {}) };
          if (nodeType === 'project') {
            if (nextCollapsed) {
              nextProjectsMap[id] = true;
            } else {
              for (const k of getProjectCollapseKeys(proj || id)) {
                delete nextProjectsMap[k];
              }
            }
          } else if (nodeType === 'worktree') {
            if (nextCollapsed) nextWorktreesMap[id] = true;
            else delete nextWorktreesMap[id];
          }
          orgState.collapsedNodes = {
            projects: nextProjectsMap,
            worktrees: nextWorktreesMap
          };
        }
        if (nodeType === 'group') {
          const g = orgState.groups.find((x) => x.id === id);
          if (g) g.collapsed = nextCollapsed;
        } else if (nodeType === 'project' && proj) {
          proj.collapsed = nextCollapsed;
        } else if (nodeType === 'worktree') {
          for (const p of orgState.projects) {
            const wt = Array.isArray(p.worktrees) ? p.worktrees.find((w) => w.worktreeId === id) : null;
            if (wt) wt.collapsed = nextCollapsed;
          }
        }
        optimisticCollapse.set(key, {
          collapsed: nextCollapsed,
          pending: false,
          targetRevision: nextRev || orgState.revision,
          token: opToken
        });
        lastBootstrapFingerprint = computeBootstrapFingerprint(orgState);
        render();
        return res;
      }
      optimisticCollapse.delete(key);
      if (hadManualOverride) manualCollapseOverrides.add(key);
      else manualCollapseOverrides.delete(key);
      syncAutoExpandActiveWorktree();
      render();
      return res;
    } catch {
      const curOpt = optimisticCollapse.get(key);
      if (!curOpt || curOpt.token === opToken) {
        optimisticCollapse.delete(key);
        if (hadManualOverride) manualCollapseOverrides.add(key);
        else manualCollapseOverrides.delete(key);
        syncAutoExpandActiveWorktree();
        render();
      }
      return null;
    }
  }

  function prefersReducedMotion() {
    try {
      return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  function hasActiveExitAnimations() {
    return archivingProjectStates.size > 0 || archivingSessionStates.size > 0;
  }

  function scheduleArchiveTimer(fn, delayMs) {
    const tmr = setTimeout(() => {
      archiveAnimationTimers.delete(tmr);
      if (!disposed) fn();
    }, delayMs);
    /** @type {any} */ (tmr).unref?.();
    archiveAnimationTimers.add(tmr);
    return tmr;
  }

  function scheduleArchiveRaf(fn) {
    if (typeof win?.requestAnimationFrame !== 'function') {
      return null;
    }
    const rafId = win.requestAnimationFrame(() => {
      archiveAnimationRafs.delete(rafId);
      if (!disposed) fn();
    });
    archiveAnimationRafs.add(rafId);
    return rafId;
  }

  function clearAllArchiveAnimations() {
    for (const tmr of Array.from(archiveAnimationTimers)) {
      clearTimeout(tmr);
    }
    archiveAnimationTimers.clear();
    for (const rafId of Array.from(archiveAnimationRafs)) {
      try { win?.cancelAnimationFrame?.(rafId); } catch {}
    }
    archiveAnimationRafs.clear();
    if (deferredOrgSyncTimer) {
      clearTimeout(deferredOrgSyncTimer);
      deferredOrgSyncTimer = null;
    }
    deferredOrgSyncMaxRev = 0;
    archivingProjectStates.clear();
    archivingSessionStates.clear();
    optimisticArchiveProjects.clear();
    optimisticArchiveSessions.clear();
    recentlyEnteredArchiveKeys.clear();
    pulseArchivedProjectsCount = false;
    pulseArchivedSessionsCount = false;
    needsPostAnimationFlush = false;
  }

  function markArchiveVisualFeedback(key, { pulseProjects = false, pulseSessions = false } = {}) {
    if (key) recentlyEnteredArchiveKeys.add(key);
    if (pulseProjects) pulseArchivedProjectsCount = true;
    if (pulseSessions) pulseArchivedSessionsCount = true;
    scheduleArchiveTimer(() => {
      if (key) recentlyEnteredArchiveKeys.delete(key);
      if (pulseProjects) pulseArchivedProjectsCount = false;
      if (pulseSessions) pulseArchivedSessionsCount = false;
    }, 280);
  }

  function clearSubmenuTimers() {
    if (submenuOpenTimer) {
      clearTimeout(submenuOpenTimer);
      submenuOpenTimer = null;
    }
    if (submenuCloseTimer) {
      clearTimeout(submenuCloseTimer);
      submenuCloseTimer = null;
    }
    if (submenuDwellTimer) {
      clearTimeout(submenuDwellTimer);
      submenuDwellTimer = null;
    }
    submenuDwellTarget = null;
  }

  function isPointInRect(pt, rect, pad = 0) {
    if (!pt || !rect) return false;
    return (
      pt.x >= rect.left - pad
      && pt.x <= rect.right + pad
      && pt.y >= rect.top - pad
      && pt.y <= rect.bottom + pad
    );
  }

  function getViewportSize() {
    const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280) || 1280;
    const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800) || 800;
    return { width: vw, height: vh };
  }

  function readElementRect(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    try {
      const r = el.getBoundingClientRect();
      if (!r) return null;
      const width = Number(r.width) || 0;
      const height = Number(r.height) || 0;
      const left = Number(r.left) || 0;
      const top = Number(r.top) || 0;
      const right = Number.isFinite(Number(r.right)) ? Number(r.right) : left + width;
      const bottom = Number.isFinite(Number(r.bottom)) ? Number(r.bottom) : top + height;
      return { left, top, right, bottom, width, height };
    } catch {
      return null;
    }
  }

  function measureStableLayoutSize(el, fallbackWidth, fallbackHeight) {
    const offW = Number(el?.offsetWidth || 0);
    const offH = Number(el?.offsetHeight || 0);
    if (offW > 0 && offH > 0) {
      return { width: Math.ceil(offW), height: Math.ceil(offH) };
    }
    const r = readElementRect(el);
    return {
      width: (r && r.width > 0) ? Math.ceil(r.width) : fallbackWidth,
      height: (r && r.height > 0) ? Math.ceil(r.height) : fallbackHeight
    };
  }

  function getFallbackTriggerAnchor(triggerEl, placement = 'right') {
    const r = readElementRect(triggerEl);
    if (r && r.width > 0 && r.height > 0) {
      const ratio = placement === 'left' ? 0.75 : 0.25;
      return {
        x: Math.round(r.left + r.width * ratio),
        y: Math.round(r.top + r.height / 2)
      };
    }
    const mr = activeMenuStableRect || readElementRect(activeMenuEl);
    if (mr) {
      return {
        x: Math.round(placement === 'left' ? mr.right - 24 : mr.left + 24),
        y: Math.round(mr.top + Math.min(48, mr.height / 2))
      };
    }
    return { x: 280, y: 160 };
  }

  function syncSafeTriangleAttrs() {
    if (!activeMenuEl?.setAttribute) return;
    const tri = submenuAimState?.triangle || null;
    if (!tri || !submenuAimState) {
      activeMenuEl.removeAttribute?.('data-safe-triangle-key');
      activeMenuEl.removeAttribute?.('data-safe-triangle-locked');
      activeMenuEl.removeAttribute?.('data-safe-triangle-placement');
      activeMenuEl.removeAttribute?.('data-safe-triangle-apex');
      activeMenuEl.removeAttribute?.('data-safe-triangle-edge-x');
      activeMenuEl.removeAttribute?.('data-safe-triangle-top-y');
      activeMenuEl.removeAttribute?.('data-safe-triangle-bottom-y');
      activeMenuEl.removeAttribute?.('data-safe-triangle-pad-y');
      activeMenuEl.removeAttribute?.('data-safe-triangle-backoff');
      return;
    }
    activeMenuEl.setAttribute('data-safe-triangle-key', submenuAimState.submenuKey);
    activeMenuEl.setAttribute('data-safe-triangle-locked', submenuAimState.locked ? 'true' : 'false');
    activeMenuEl.setAttribute('data-safe-triangle-placement', tri.placement);
    activeMenuEl.setAttribute('data-safe-triangle-apex', `${tri.apex.x},${tri.apex.y}`);
    activeMenuEl.setAttribute('data-safe-triangle-edge-x', String(tri.edgeX));
    activeMenuEl.setAttribute('data-safe-triangle-top-y', String(tri.topVertex.y));
    activeMenuEl.setAttribute('data-safe-triangle-bottom-y', String(tri.bottomVertex.y));
    activeMenuEl.setAttribute('data-safe-triangle-pad-y', String(tri.verticalPadPx));
    activeMenuEl.setAttribute('data-safe-triangle-backoff', String(tri.apexBackoffPx));
  }

  function rebuildSafeTriangleForEntry(submenuKey, entry, { anchorPoint = null, locked = false, enteredSubmenu = false } = {}) {
    if (!submenuKey || !entry?.stableRect) {
      submenuAimState = null;
      syncSafeTriangleAttrs();
      return;
    }
    const placement = entry.stableRect.placement || 'right';
    const hasFiniteAnchor = Boolean(anchorPoint && Number.isFinite(anchorPoint.x) && Number.isFinite(anchorPoint.y));
    const anchorInsidePrimary = hasFiniteAnchor && (!activeMenuStableRect || isPointInRect(anchorPoint, activeMenuStableRect, 12));
    const resolvedAnchor = anchorInsidePrimary
      ? { x: anchorPoint.x, y: anchorPoint.y }
      : getFallbackTriggerAnchor(entry.triggerEl, placement);
    const triangle = computeSubmenuSafeTriangle({
      anchorPoint: resolvedAnchor,
      submenuRect: entry.stableRect,
      placement
    });
    submenuAimState = {
      submenuKey,
      locked: Boolean(locked),
      enteredSubmenu: Boolean(enteredSubmenu),
      anchorPoint: resolvedAnchor,
      triangle,
      submenuRect: entry.stableRect
    };
    syncSafeTriangleAttrs();
  }

  function lockActiveSafeTriangle() {
    if (!submenuAimState || submenuAimState.locked || submenuAimState.enteredSubmenu) return;
    submenuAimState.locked = true;
    syncSafeTriangleAttrs();
  }

  function isPointerProtectedBySafeTriangle(pt) {
    if (!openSubmenuKey || !submenuAimState || submenuAimState.submenuKey !== openSubmenuKey) return false;
    if (submenuAimState.enteredSubmenu) return false;
    if (!pt || !submenuAimState.triangle) return false;
    return isPointInSafeTriangle(pt, submenuAimState.triangle);
  }

  function scheduleDwellMenuIntent(targetKey, actionFn) {
    if (submenuDwellTarget === targetKey && submenuDwellTimer) return;
    if (submenuDwellTimer) {
      clearTimeout(submenuDwellTimer);
      submenuDwellTimer = null;
    }
    submenuDwellTarget = targetKey;
    submenuDwellTimer = setTimeout(() => {
      submenuDwellTimer = null;
      submenuDwellTarget = null;
      if (disposed || !openMenuKey) return;
      actionFn();
    }, SUBMENU_SAFE_TRIANGLE_SPEC.dwellSwitchMs);
  }

  function handleHoverSubmenuTrigger(submenuKey, pointerPos = null) {
    if (!openMenuKey || !activeMenuSubmenus.has(submenuKey)) return;
    if (pointerPos && Number.isFinite(pointerPos.x) && Number.isFinite(pointerPos.y)) {
      lastMenuPointerPos = { x: pointerPos.x, y: pointerPos.y };
    }
    if (openSubmenuKey === submenuKey) {
      clearSubmenuTimers();
      const entry = activeMenuSubmenus.get(submenuKey);
      if (entry?.stableRect) {
        rebuildSafeTriangleForEntry(submenuKey, entry, {
          anchorPoint: lastMenuPointerPos,
          locked: false,
          enteredSubmenu: false
        });
      }
      return;
    }
    if (!openSubmenuKey) {
      scheduleSubmenuOpen(submenuKey);
      return;
    }
    lockActiveSafeTriangle();
    const checkPt = lastMenuPointerPos;
    if (isPointerProtectedBySafeTriangle(checkPt)) {
      scheduleDwellMenuIntent(submenuKey, () => {
        setOpenSubmenu(submenuKey, { anchorPoint: lastMenuPointerPos });
      });
      return;
    }
    setOpenSubmenu(submenuKey, { anchorPoint: lastMenuPointerPos });
  }

  function handleHoverPlainMenuItem(pointerPos = null) {
    if (!openMenuKey || !openSubmenuKey) return;
    if (pointerPos && Number.isFinite(pointerPos.x) && Number.isFinite(pointerPos.y)) {
      lastMenuPointerPos = { x: pointerPos.x, y: pointerPos.y };
    }
    lockActiveSafeTriangle();
    const checkPt = lastMenuPointerPos;
    if (isPointerProtectedBySafeTriangle(checkPt)) {
      scheduleDwellMenuIntent('__plain__', () => {
        setOpenSubmenu(null);
      });
      return;
    }
    scheduleSubmenuClose(null, 80);
  }

  function syncMenuHostAttributes(host) {
    if (!host) return;
    const htmlEl = doc?.documentElement;
    for (const attr of ['data-agy-theme', 'data-agy-compact-viewport', 'data-agy-short-viewport']) {
      const val = hostContainerEl?.getAttribute?.(attr) || htmlEl?.getAttribute?.(attr) || '';
      if (val) host.setAttribute?.(attr, val);
      else host.removeAttribute?.(attr);
    }
    if (host.style?.setProperty) {
      host.style.setProperty('--agy-sb-font-size', `${normalizeFontSize(settings.fontSize)}px`);
    }
  }

  function ensureMenuHost() {
    if (!doc) return null;
    if (!menuHostEl || (!menuHostEl.parentNode && !menuHostEl.parentElement)) {
      const existing = doc.getElementById?.('agy-sidebar-menu-root');
      if (existing) {
        try { existing.remove?.(); } catch {}
      }
      const host = doc.createElement('div');
      host.id = 'agy-sidebar-menu-root';
      const mountParent = doc.body || doc.documentElement || sidebarRootEl;
      if (!mountParent) return null;
      mountParent.appendChild(host);
      const sr = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
      const styleEl = doc.createElement('style');
      styleEl.textContent = MENU_SHADOW_CSS;
      sr.appendChild(styleEl);
      menuHostEl = host;
      menuShadowRoot = sr;
    }
    syncMenuHostAttributes(menuHostEl);
    return menuShadowRoot;
  }

  function positionActiveMenuEl() {
    if (!activeMenuEl) return;
    const vp = getViewportSize();
    const triggerRect = readElementRect(activeMenuAnchorEl);
    const rowRect = readElementRect(activeMenuRowEl);
    const sidebarRect = readElementRect(hostContainerEl) || readElementRect(sidebarRootEl);
    const size = measureStableLayoutSize(activeMenuEl, 212, 240);
    const pos = computeFlyoutMenuPosition({
      triggerRect,
      rowRect,
      sidebarRect,
      menuWidth: size.width,
      menuHeight: size.height,
      viewportWidth: vp.width,
      viewportHeight: vp.height
    });
    const clampedH = Math.min(size.height, pos.maxHeight);
    activeMenuStableRect = {
      left: pos.left,
      top: pos.top,
      right: pos.left + size.width,
      bottom: pos.top + clampedH,
      width: size.width,
      height: clampedH,
      placement: pos.placement
    };
    activeMenuEl.setAttribute('data-placement', pos.placement);
    if (activeMenuEl.style) {
      activeMenuEl.style.left = `${pos.left}px`;
      activeMenuEl.style.top = `${pos.top}px`;
      activeMenuEl.style.maxHeight = `${pos.maxHeight}px`;
    }
  }

  function positionSubmenuEntry(entry) {
    if (!entry?.submenuEl || !activeMenuEl) return;
    const vp = getViewportSize();
    const parentMenuRect = activeMenuStableRect || readElementRect(activeMenuEl);
    const triggerRect = readElementRect(entry.triggerEl);
    const size = measureStableLayoutSize(entry.submenuEl, 196, 160);
    const pos = computeSubmenuFlyoutPosition({
      parentMenuRect,
      triggerRect,
      submenuWidth: size.width,
      submenuHeight: size.height,
      viewportWidth: vp.width,
      viewportHeight: vp.height
    });
    const clampedH = Math.min(size.height, pos.maxHeight);
    entry.stableRect = {
      left: pos.left,
      top: pos.top,
      right: pos.left + size.width,
      bottom: pos.top + clampedH,
      width: size.width,
      height: clampedH,
      placement: pos.placement
    };
    entry.submenuEl.setAttribute('data-placement', pos.placement);
    if (entry.submenuEl.style) {
      entry.submenuEl.style.left = `${pos.left}px`;
      entry.submenuEl.style.top = `${pos.top}px`;
      entry.submenuEl.style.maxHeight = `${pos.maxHeight}px`;
    }
  }

  function syncOpenSubmenus({ focusFirst = false, anchorPoint = null, preserveLockedAim = false } = {}) {
    let openedKey = null;
    let openedEntry = null;
    for (const [key, entry] of activeMenuSubmenus.entries()) {
      const isOpen = Boolean(openSubmenuKey && openSubmenuKey === key);
      entry.wrapEl?.setAttribute?.('data-submenu-open', isOpen ? 'true' : 'false');
      entry.triggerEl?.setAttribute?.('aria-expanded', isOpen ? 'true' : 'false');
      entry.submenuEl?.setAttribute?.('data-submenu-open', isOpen ? 'true' : 'false');
      if (isOpen) {
        openedKey = key;
        openedEntry = entry;
        positionSubmenuEntry(entry);
      }
    }
    if (openedKey && openedEntry) {
      const keepLocked = Boolean(
        preserveLockedAim
        && submenuAimState
        && submenuAimState.submenuKey === openedKey
        && submenuAimState.locked
      );
      rebuildSafeTriangleForEntry(openedKey, openedEntry, {
        anchorPoint: keepLocked ? submenuAimState.anchorPoint : (anchorPoint || lastMenuPointerPos),
        locked: keepLocked,
        enteredSubmenu: keepLocked ? Boolean(submenuAimState?.enteredSubmenu) : false
      });
    } else {
      submenuAimState = null;
      syncSafeTriangleAttrs();
    }
    if (openedEntry && focusFirst) {
      const firstEnabled = Array.from(openedEntry.submenuEl.querySelectorAll?.('button.agy-sb-menu-item') || [])
        .find((btn) => !btn.disabled);
      if (firstEnabled && typeof firstEnabled.focus === 'function') {
        try { firstEnabled.focus(); } catch {}
      }
    }
  }

  function setOpenSubmenu(submenuKey, { focusFirst = false, anchorPoint = null } = {}) {
    clearSubmenuTimers();
    const next = submenuKey || null;
    if (openSubmenuKey === next && !focusFirst) {
      if (next) {
        const entry = activeMenuSubmenus.get(next);
        if (entry) {
          positionSubmenuEntry(entry);
          rebuildSafeTriangleForEntry(next, entry, {
            anchorPoint: anchorPoint || lastMenuPointerPos,
            locked: false,
            enteredSubmenu: false
          });
        }
      }
      return;
    }
    openSubmenuKey = next;
    syncOpenSubmenus({ focusFirst, anchorPoint });
  }

  function scheduleSubmenuOpen(submenuKey) {
    clearSubmenuTimers();
    if (!submenuKey) return;
    if (openSubmenuKey === submenuKey) return;
    submenuOpenTimer = setTimeout(() => {
      submenuOpenTimer = null;
      if (disposed || !openMenuKey || !activeMenuSubmenus.has(submenuKey)) return;
      openSubmenuKey = submenuKey;
      syncOpenSubmenus({ anchorPoint: lastMenuPointerPos });
    }, 80);
  }

  function scheduleSubmenuClose(targetKey = null, delayMs = 80) {
    if (submenuOpenTimer) {
      clearTimeout(submenuOpenTimer);
      submenuOpenTimer = null;
    }
    if (submenuCloseTimer) {
      clearTimeout(submenuCloseTimer);
      submenuCloseTimer = null;
    }
    submenuCloseTimer = setTimeout(() => {
      submenuCloseTimer = null;
      if (disposed || !openMenuKey) return;
      if (targetKey && openSubmenuKey !== targetKey) return;
      if (!openSubmenuKey) return;
      openSubmenuKey = null;
      syncOpenSubmenus();
    }, delayMs);
  }

  function clearMenuPortalContent() {
    clearSubmenuTimers();
    activeMenuSubmenus.clear();
    activeMenuEl = null;
    activeMenuStableRect = null;
    submenuAimState = null;
    lastMenuPointerPos = null;
    if (menuShadowRoot) {
      const nodes = Array.from(menuShadowRoot.querySelectorAll?.('.agy-sb-menu, .agy-sb-submenu') || []);
      for (const n of nodes) {
        n.remove?.();
      }
    }
  }

  function dismissOpenMenusInDom({ restoreFocus = false } = {}) {
    const prevAnchor = activeMenuAnchorEl;
    openMenuKey = null;
    openSubmenuKey = null;
    pendingRenderMenuSpec = null;
    clearMenuPortalContent();
    activeMenuAnchorEl = null;
    activeMenuRowEl = null;
    if (menuHostEl) {
      try { menuHostEl.remove?.(); } catch {}
    }
    menuHostEl = null;
    menuShadowRoot = null;
    if (shadowRoot?.querySelectorAll) {
      for (const menuEl of Array.from(shadowRoot.querySelectorAll('.agy-sb-menu'))) {
        menuEl.remove?.();
      }
      for (const openRow of Array.from(shadowRoot.querySelectorAll('[data-menu-open="true"]'))) {
        openRow.setAttribute?.('data-menu-open', 'false');
      }
      for (const openBtn of Array.from(shadowRoot.querySelectorAll('button[aria-expanded="true"][data-action$="-menu"]'))) {
        openBtn.setAttribute?.('aria-expanded', 'false');
      }
    }
    if (restoreFocus && prevAnchor && typeof prevAnchor.focus === 'function') {
      try { prevAnchor.focus(); } catch {}
    }
  }

  /**
   * Mounts a flyout menu into the top-level #agy-sidebar-menu-root portal and
   * positions it to the right of the sidebar (with viewport edge clamping).
   * @param {{ menuKey: string, menuType: string, anchorEl: any, rowEl: any, depth?: number, buildMenu: () => any, preserveSubmenu?: boolean }} opts
   */
  function openFlyoutMenu({ menuKey, menuType, anchorEl, rowEl, depth = 0, buildMenu, preserveSubmenu = false }) {
    const savedSubmenu = preserveSubmenu ? openSubmenuKey : null;
    dismissOpenMenusInDom();
    if (!menuKey || typeof buildMenu !== 'function') return;
    const sr = ensureMenuHost();
    if (!sr) return;
    openMenuKey = menuKey;
    openSubmenuKey = savedSubmenu;
    activeMenuAnchorEl = anchorEl || null;
    activeMenuRowEl = rowEl || null;
    rowEl?.setAttribute?.('data-menu-open', 'true');
    anchorEl?.setAttribute?.('aria-expanded', 'true');

    const registrations = [];
    collectingMenuSubmenus = registrations;
    let menuEl = null;
    try {
      menuEl = buildMenu();
    } finally {
      collectingMenuSubmenus = null;
    }
    if (!menuEl) {
      dismissOpenMenusInDom();
      return;
    }
    menuEl.setAttribute('role', 'menu');
    menuEl.setAttribute('data-flyout', 'true');
    menuEl.setAttribute('data-menu-key', menuKey);
    menuEl.setAttribute('data-menu-type', menuType || 'node');
    menuEl.setAttribute('data-depth', String(depth));
    menuEl.setAttribute('tabindex', '-1');
    sr.appendChild(menuEl);
    activeMenuEl = menuEl;

    for (const reg of registrations) {
      activeMenuSubmenus.set(reg.submenuKey, reg);
      sr.appendChild(reg.submenuEl);
    }

    if (openSubmenuKey && !activeMenuSubmenus.has(openSubmenuKey)) {
      openSubmenuKey = null;
    }

    positionActiveMenuEl();
    syncOpenSubmenus();
    if (typeof win?.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => {
        if (disposed || openMenuKey !== menuKey || !activeMenuEl) return;
        positionActiveMenuEl();
        if (openSubmenuKey) syncOpenSubmenus({ preserveLockedAim: true });
      });
    }
  }

  function findProjectWrapsInDom(projId) {
    if (!shadowRoot?.querySelectorAll) return [];
    return Array.from(shadowRoot.querySelectorAll('.agy-sb-project-wrap'))
      .filter((el) => el.getAttribute?.('data-project-id') === projId);
  }

  function findSessionWrapsInDom(cascadeId) {
    if (!shadowRoot?.querySelectorAll) return [];
    return Array.from(shadowRoot.querySelectorAll('.agy-sb-session-wrap'))
      .filter((el) => el.getAttribute?.('data-session-id') === cascadeId);
  }

  function measureElementHeightPx(el, fallbackPx = 32) {
    if (!el) return fallbackPx;
    try {
      const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      if (rect && Number.isFinite(rect.height) && rect.height > 0) {
        return Math.ceil(rect.height);
      }
    } catch {}
    const offH = Number(el.offsetHeight || el.scrollHeight || 0);
    return offH > 0 ? Math.ceil(offH) : fallbackPx;
  }

  function applyInPlaceArchiveStatusBadge(wrapEl, nextArchived) {
    if (!wrapEl?.querySelector) return;
    const projRow = wrapEl.querySelector('[data-node-type="project"]') || wrapEl;
    const metaIdle = projRow.querySelector?.('.agy-sb-meta-idle');
    if (!metaIdle) return;
    if (!metaIdle.querySelector?.('[data-role="archiving-status"]')) {
      metaIdle.textContent = '';
      const archBadge = buildEl(
        'span',
        'agy-sb-archiving-badge',
        nextArchived ? t('status.archivingProject') : t('status.unarchivingProject')
      );
      archBadge.setAttribute('data-role', 'archiving-status');
      metaIdle.appendChild(archBadge);
    }
  }

  function restoreExitWrapStyles(wraps) {
    for (const wrapEl of (Array.isArray(wraps) ? wraps : [])) {
      if (!wrapEl) continue;
      wrapEl.removeAttribute?.('data-archiving');
      wrapEl.removeAttribute?.('data-archive-phase');
      wrapEl.style?.removeProperty?.('max-height');
      wrapEl.style?.removeProperty?.('overflow');
      wrapEl.style?.removeProperty?.('margin-top');
      wrapEl.style?.removeProperty?.('margin-bottom');
    }
  }

  function hasFollowingElementSibling(el) {
    if (!el) return false;
    if (el.nextElementSibling !== undefined) return Boolean(el.nextElementSibling);
    const siblings = el.parentElement?.children;
    if (!Array.isArray(siblings)) return false;
    const idx = siblings.indexOf(el);
    return idx >= 0 && idx < siblings.length - 1;
  }

  function startInPlaceExitAnimation(wraps, { targetArchived, gapPx = 2, durationMs = archiveAnimationMs, onCollapseStart, onComplete }) {
    const mode = targetArchived ? 'archiving' : 'unarchiving';
    const validWraps = Array.isArray(wraps) ? wraps.filter(Boolean) : [];
    let finished = false;
    let cancelled = false;
    let rafId = null;
    let timerId = null;

    const cleanup = () => {
      if (rafId !== null) {
        archiveAnimationRafs.delete(rafId);
        try { win?.cancelAnimationFrame?.(rafId); } catch {}
        rafId = null;
      }
      if (timerId !== null) {
        archiveAnimationTimers.delete(timerId);
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const finish = () => {
      if (finished || cancelled || disposed) return;
      finished = true;
      cleanup();
      onComplete?.();
    };

    // Frame 0: lock exact measured pixel height on the live DOM node so CSS can interpolate height -> 0 smoothly
    for (const wrapEl of validWraps) {
      const h = measureElementHeightPx(wrapEl, gapPx === 1 ? 30 : 34);
      wrapEl.style?.setProperty?.('max-height', `${h}px`);
      wrapEl.style?.setProperty?.('overflow', 'hidden');
      wrapEl.setAttribute?.('data-archiving', mode);
      wrapEl.setAttribute?.('data-archive-phase', 'preparing');
    }

    if (durationMs <= 0 || validWraps.length === 0) {
      timerId = scheduleArchiveTimer(() => {
        timerId = null;
        finish();
      }, 0);
      return () => {
        cancelled = true;
        cleanup();
      };
    }

    for (const wrapEl of validWraps) {
      try { void wrapEl.offsetHeight; } catch {}
    }

    // Frame 1 (next rAF): transition opacity + transform + max-height: 0 + flex-gap compensation in one fluid curve
    rafId = scheduleArchiveRaf(() => {
      rafId = null;
      if (cancelled || disposed) return;
      onCollapseStart?.();
      for (const wrapEl of validWraps) {
        wrapEl.setAttribute?.('data-archive-phase', 'collapsing');
        wrapEl.style?.setProperty?.('max-height', '0px');
        wrapEl.style?.setProperty?.('margin-top', '0px');
        const hasFollowingSibling = hasFollowingElementSibling(wrapEl);
        wrapEl.style?.setProperty?.('margin-bottom', hasFollowingSibling ? `${-gapPx}px` : '0px');
      }
      timerId = scheduleArchiveTimer(() => {
        timerId = null;
        finish();
      }, durationMs);
    });

    return () => {
      cancelled = true;
      cleanup();
    };
  }

  function showToastWithoutDisruptingAnimations(banner) {
    toastBanner = banner;
    if (!hasActiveExitAnimations()) {
      render();
      return;
    }
    needsPostAnimationFlush = true;
    if (!contentEl) return;
    const existing = contentEl.querySelector?.('.agy-sb-banner[data-banner="toast"]');
    if (existing) existing.remove?.();
    const tb = buildEl('div', 'agy-sb-banner');
    tb.setAttribute('data-tone', banner.tone || 'warn');
    tb.setAttribute('data-banner', 'toast');
    tb.appendChild(buildEl('div', 'agy-sb-banner-text', banner.text));
    const actions = buildEl('div', 'agy-sb-banner-actions');
    const closeBtn = buildIconEl('button', 'agy-sb-btn agy-sb-btn-icon', ICON_CLOSE_SVG);
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', t('action.close'));
    closeBtn.setAttribute('title', t('action.close'));
    closeBtn.addEventListener('click', () => { toastBanner = null; render(); });
    actions.appendChild(closeBtn);
    tb.appendChild(actions);
    if (contentEl.firstChild && typeof contentEl.insertBefore === 'function') {
      contentEl.insertBefore(tb, contentEl.firstChild);
    } else {
      contentEl.appendChild(tb);
    }
  }

  function flushPostAnimationState() {
    if (disposed || isDragging || hasActiveExitAnimations()) return;
    if (pendingOrgSnapshot) {
      const snap = pendingOrgSnapshot;
      pendingOrgSnapshot = null;
      if (needsPostAnimationFlush) lastBootstrapFingerprint = '';
      needsPostAnimationFlush = false;
      applyBootstrapPayload(snap);
      return;
    }
    if (needsPostAnimationFlush) {
      needsPostAnimationFlush = false;
      render();
    }
  }

  function scheduleDeferredOrgSync(minRevision = 0) {
    if (minRevision > deferredOrgSyncMaxRev) {
      deferredOrgSyncMaxRev = minRevision;
    }
    if (deferredOrgSyncTimer) {
      clearTimeout(deferredOrgSyncTimer);
      deferredOrgSyncTimer = null;
    }
    if (hasActiveExitAnimations() || optimisticArchiveProjects.size > 0 || optimisticArchiveSessions.size > 0) {
      return;
    }
    if (deferredOrgSyncMaxRev > orgState.revision) {
      const targetRev = deferredOrgSyncMaxRev;
      deferredOrgSyncTimer = setTimeout(() => {
        deferredOrgSyncTimer = null;
        if (disposed) return;
        if (hasActiveExitAnimations() || optimisticArchiveProjects.size > 0 || optimisticArchiveSessions.size > 0) {
          return;
        }
        if (targetRev > orgState.revision) {
          deferredOrgSyncMaxRev = 0;
          void refreshBootstrap({ orgOnly: true });
        } else {
          deferredOrgSyncMaxRev = 0;
        }
      }, 24);
      deferredOrgSyncTimer.unref?.();
    } else {
      deferredOrgSyncMaxRev = 0;
    }
  }

  function overlayOptimisticArchives(payload) {
    if (!payload) return;
    if (optimisticArchiveProjects.size > 0 && Array.isArray(payload.projects)) {
      const nextArchivedMap = { ...(payload.archivedProjects || {}) };
      let nextPinsProjects = Array.isArray(payload.pins?.projects) ? [...payload.pins.projects] : null;
      for (const [projId, entry] of optimisticArchiveProjects.entries()) {
        if (!entry?.committed) continue;
        const target = payload.projects.find((p) => p.id === projId);
        if (target) {
          target.archived = entry.targetArchived;
          if (entry.targetArchived) {
            target.pinned = false;
            target.groupId = null;
          } else {
            target.groupId = entry.optimisticGroupId ?? target.groupId ?? null;
          }
        }
        if (entry.targetArchived) {
          if (!nextArchivedMap[projId]) {
            nextArchivedMap[projId] = {
              archivedAt: new Date().toISOString(),
              previousGroupId: entry.prevSnapshot?.groupId || null
            };
          }
          if (nextPinsProjects) {
            nextPinsProjects = nextPinsProjects.filter((pid) => pid !== projId);
          }
        } else {
          delete nextArchivedMap[projId];
        }
      }
      payload.archivedProjects = nextArchivedMap;
      payload.archivedProjectCount = Object.keys(nextArchivedMap).length;
      if (nextPinsProjects) {
        payload.pins = { ...(payload.pins || {}), projects: nextPinsProjects };
      }
    }

    if (optimisticArchiveSessions.size > 0 && Array.isArray(payload.sessions)) {
      let countDelta = 0;
      let nextPinsSessions = Array.isArray(payload.pins?.sessions) ? [...payload.pins.sessions] : null;
      const nextArchSessions = payload.archivedSessions && typeof payload.archivedSessions === 'object'
        ? { ...payload.archivedSessions }
        : null;
      for (const [cid, entry] of optimisticArchiveSessions.entries()) {
        if (!entry?.committed) continue;
        const target = payload.sessions.find((s) => s.cascadeId === cid);
        if (target && Boolean(target.archived) !== entry.targetArchived) {
          target.archived = entry.targetArchived;
          countDelta += entry.targetArchived ? 1 : -1;
          if (entry.targetArchived) target.pinned = false;
        }
        if (entry.targetArchived && nextPinsSessions) {
          nextPinsSessions = nextPinsSessions.filter((id) => id !== cid);
        }
        if (nextArchSessions) {
          if (entry.targetArchived) {
            if (!nextArchSessions[cid]) {
              nextArchSessions[cid] = { archivedAt: new Date().toISOString() };
            }
          } else {
            delete nextArchSessions[cid];
          }
        }
      }
      if (countDelta !== 0) {
        payload.archivedCount = Math.max(0, Number(payload.archivedCount || 0) + countDelta);
      }
      if (nextPinsSessions) {
        payload.pins = { ...(payload.pins || {}), sessions: nextPinsSessions };
      }
      if (nextArchSessions) {
        payload.archivedSessions = nextArchSessions;
      }
    }
  }

  function applyLocalProjectArchiveResult(projId, nextArchived, archRes = null, { isOptimistic = false, optimisticGroupId = null } = {}) {
    const nextRev = Number(archRes?.revision || 0);
    if (nextRev > orgState.revision) {
      orgState.revision = nextRev;
    }
    const resolvedId = archRes?.id || projId;
    const target = orgState.projects.find((p) => p.id === projId || p.id === resolvedId);
    const prevGroupId = target?.groupId || null;

    if (!isOptimistic && optimisticArchiveProjects.size === 0 && archRes?.archivedProjects && typeof archRes.archivedProjects === 'object') {
      orgState.archivedProjects = { ...archRes.archivedProjects };
      orgState.archivedProjectCount = Object.keys(orgState.archivedProjects).length;
    } else {
      const nextMap = { ...(orgState.archivedProjects || {}) };
      if (nextArchived) {
        nextMap[resolvedId] = archRes?.archivedProjects?.[resolvedId] || nextMap[resolvedId] || {
          archivedAt: new Date().toISOString(),
          previousGroupId: prevGroupId
        };
      } else {
        delete nextMap[projId];
        delete nextMap[resolvedId];
        if (target?.nativeProjectId) delete nextMap[target.nativeProjectId];
        if (Array.isArray(target?.aliases)) {
          for (const al of target.aliases) delete nextMap[al];
        }
        if (Array.isArray(target?.mergedProjectIds)) {
          for (const mid of target.mergedProjectIds) delete nextMap[mid];
        }
      }
      orgState.archivedProjects = nextMap;
      orgState.archivedProjectCount = (!isOptimistic && optimisticArchiveProjects.size === 0 && Number.isFinite(Number(archRes?.archivedProjectCount)))
        ? Number(archRes.archivedProjectCount)
        : Object.keys(nextMap).length;
    }

    if (target) {
      target.archived = nextArchived;
      if (nextArchived) {
        target.previousGroupId = prevGroupId ?? target.previousGroupId ?? null;
        target.archivedAt = orgState.archivedProjects?.[resolvedId]?.archivedAt || target.archivedAt || new Date().toISOString();
        target.pinned = false;
        target.groupId = null;
        delete target.restoredAt;
      } else {
        const nextGroupId = archRes
          ? (archRes.groupId ?? archRes.project?.groupId ?? null)
          : optimisticGroupId;
        target.groupId = nextGroupId;
        delete target.archivedAt;
        target.restoredAt = archRes?.project?.restoredAt || new Date().toISOString();
        const destKey = nextGroupId || '__ungrouped__';
        const curBucket = orgState.projectOrder?.[destKey] || { pinned: [], normal: [] };
        const curNormal = Array.isArray(curBucket.normal) ? curBucket.normal.filter((id) => id !== target.id) : [];
        orgState.projectOrder = {
          ...(orgState.projectOrder || {}),
          [destKey]: {
            pinned: Array.isArray(curBucket.pinned) ? curBucket.pinned : [],
            normal: [target.id, ...curNormal]
          }
        };
      }
    }
    if (nextArchived && Array.isArray(orgState.pins?.projects)) {
      orgState.pins = {
        ...orgState.pins,
        projects: orgState.pins.projects.filter((pid) => pid !== projId && pid !== resolvedId)
      };
    }
    lastBootstrapFingerprint = computeBootstrapFingerprint(orgState);
  }

  function rollbackOptimisticProjectArchive(projId, entry) {
    if (!entry?.committed) return;
    const snap = entry.prevSnapshot || {};
    const target = orgState.projects.find((p) => p.id === projId);
    if (target) {
      target.archived = Boolean(snap.archived);
      target.pinned = Boolean(snap.pinned);
      target.groupId = snap.groupId || null;
      if (snap.archivedAt) target.archivedAt = snap.archivedAt;
      else delete target.archivedAt;
      if (snap.previousGroupId) target.previousGroupId = snap.previousGroupId;
    }
    const nextMap = { ...(orgState.archivedProjects || {}) };
    if (snap.archivedEntry) nextMap[projId] = { ...snap.archivedEntry };
    else delete nextMap[projId];
    orgState.archivedProjects = nextMap;
    orgState.archivedProjectCount = Object.keys(nextMap).length;
    if (snap.hadPin && Array.isArray(orgState.pins?.projects) && !orgState.pins.projects.includes(projId)) {
      orgState.pins = {
        ...orgState.pins,
        projects: [...orgState.pins.projects, projId]
      };
    }
    lastBootstrapFingerprint = computeBootstrapFingerprint(orgState);
  }

  async function archiveWorktreeAction(proj, wt, nextArchived) {
    const wtId = String(wt?.worktreeId || '').trim();
    if (!wtId) return { ok: false, error: 'INVALID_WORKTREE_ID' };
    const wantArchived = Boolean(nextArchived);
    if (wantArchived && wt?.isMain) {
      toastBanner = { tone: 'error', text: t('error.cannotArchiveMainWorktree') };
      render();
      return { ok: false, error: 'CANNOT_ARCHIVE_MAIN_WORKTREE' };
    }
    dismissOpenMenusInDom();
    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/org/worktree/archive', {
        worktreeId: wtId,
        archived: wantArchived,
        isMain: Boolean(wt?.isMain),
        projectId: proj?.id || wt?.projectId || null,
        projectName: proj?.name || wt?.projectName || proj?.rootPath || null,
        repoRootPath: proj?.repoRootPath || proj?.rootPath || wt?.repoRootPath || null,
        path: wt?.path || null,
        branch: wt?.branch || '',
        displayLabel: wt?.displayLabel || ''
      });
      if (!res || res.ok === false) {
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.archiveWorktreeFailed') };
        render();
        return res || { ok: false, error: 'ARCHIVE_WORKTREE_FAILED' };
      }
      if (wantArchived) {
        markArchiveVisualFeedback(`wt:${wtId}`, { pulseProjects: true });
      }
      await refreshBootstrap({ orgOnly: true });
      return res;
    } catch {
      toastBanner = { tone: 'error', text: t('error.archiveWorktreeFailed') };
      render();
      return { ok: false, error: 'ARCHIVE_WORKTREE_FAILED' };
    }
  }

  async function archiveProjectAction(proj, nextArchived) {
    const projId = String(proj?.id || '').trim();
    if (!projId) return { ok: false, error: 'MISSING_PROJECT_ID' };
    if (archivingProjectStates.has(projId) || optimisticArchiveProjects.has(projId)) {
      return { ok: true, noop: true };
    }

    const wantArchived = Boolean(nextArchived);
    const opToken = ++archiveOpSeq;
    const targetProj = orgState.projects.find((p) => p.id === projId) || proj;
    const prevSnapshot = {
      archived: Boolean(targetProj?.archived),
      archivedAt: targetProj?.archivedAt || null,
      previousGroupId: targetProj?.previousGroupId || null,
      groupId: targetProj?.groupId || null,
      pinned: Boolean(targetProj?.pinned),
      archivedEntry: orgState.archivedProjects?.[projId] ? { ...orgState.archivedProjects[projId] } : null,
      hadPin: Array.isArray(orgState.pins?.projects) && orgState.pins.projects.includes(projId)
    };
    const prevGroupStillExists = Boolean(
      prevSnapshot.previousGroupId && orgState.groups.some((g) => g.id === prevSnapshot.previousGroupId)
    );
    const optimisticGroupId = !wantArchived && prevGroupStillExists ? prevSnapshot.previousGroupId : null;

    // Close open menu immediately in-place so live DOM nodes keep their transition baseline
    dismissOpenMenusInDom();
    const wraps = findProjectWrapsInDom(projId);
    for (const wrapEl of wraps) {
      applyInPlaceArchiveStatusBadge(wrapEl, wantArchived);
    }

    const hasBrowserRaf = typeof win?.requestAnimationFrame === 'function';
    const shouldAnimate = hasBrowserRaf && !prefersReducedMotion();

    const optEntry = {
      targetArchived: wantArchived,
      opToken,
      committed: false,
      optimisticGroupId,
      prevSnapshot
    };
    optimisticArchiveProjects.set(projId, optEntry);

    const mergedIds = Array.isArray(targetProj?.mergedProjectIds)
      ? targetProj.mergedProjectIds
      : (Array.isArray(proj?.mergedProjectIds) ? proj.mergedProjectIds : undefined);
    const nativePid = targetProj?.nativeProjectId || proj?.nativeProjectId || undefined;

    const reqPromise = (/** @type {any} */ (ctx.bridge)).post('/org/project', {
      action: wantArchived ? 'archive' : 'unarchive',
      id: projId,
      archived: wantArchived,
      rootPath: targetProj?.rootPath || proj?.rootPath || '',
      workspaceUri: targetProj?.uri || proj?.uri || '',
      projectName: targetProj?.name || proj?.name || '',
      ...(mergedIds && mergedIds.length > 0 ? { mergedProjectIds: mergedIds } : {}),
      ...(nativePid ? { nativeProjectId: nativePid } : {})
    });

    if (hasBrowserRaf) {
      let settledRes = null;
      const cancelAnim = startInPlaceExitAnimation(wraps, {
        targetArchived: wantArchived,
        gapPx: 2,
        durationMs: shouldAnimate ? archiveAnimationMs : 0,
        onCollapseStart: () => {
          const curAnim = archivingProjectStates.get(projId);
          if (curAnim && curAnim.opToken === opToken) {
            curAnim.phase = 'collapsing';
          }
        },
        onComplete: () => {
          const curAnim = archivingProjectStates.get(projId);
          if (!curAnim || curAnim.opToken !== opToken) return;
          archivingProjectStates.delete(projId);
          optEntry.committed = true;
          if (settledRes) {
            optimisticArchiveProjects.delete(projId);
          }
          applyLocalProjectArchiveResult(projId, wantArchived, settledRes, {
            isOptimistic: !settledRes,
            optimisticGroupId
          });
          markArchiveVisualFeedback(`project:${projId}`, { pulseProjects: wantArchived });
          if (hasActiveExitAnimations()) {
            for (const w of wraps) w.remove?.();
            const archCountEl = shadowRoot?.querySelector?.('[data-node-type="archived-group"] .agy-sb-count');
            if (archCountEl) {
              archCountEl.textContent = String(orgState.projects.filter((p) => Boolean(p.archived)).length);
            }
            needsPostAnimationFlush = true;
          } else {
            needsPostAnimationFlush = true;
            flushPostAnimationState();
          }
          scheduleDeferredOrgSync();
        }
      });
      archivingProjectStates.set(projId, {
        targetArchived: wantArchived,
        phase: 'preparing',
        opToken,
        cancelAnim
      });

      try {
        const archRes = await reqPromise;
        if (archRes?.ok) {
          settledRes = archRes;
          if (optEntry.committed) {
            optimisticArchiveProjects.delete(projId);
            const prevGroupAfterCommit = orgState.projects.find((p) => p.id === projId)?.groupId || null;
            applyLocalProjectArchiveResult(projId, wantArchived, archRes, { isOptimistic: false });
            const nextGroupAfterServer = orgState.projects.find((p) => p.id === projId)?.groupId || null;
            if (prevGroupAfterCommit !== nextGroupAfterServer && !hasActiveExitAnimations()) {
              render();
            }
          }
          scheduleDeferredOrgSync();
          return archRes;
        }

        const animState = archivingProjectStates.get(projId);
        if (animState && animState.opToken === opToken) {
          animState.cancelAnim?.();
          archivingProjectStates.delete(projId);
        }
        optimisticArchiveProjects.delete(projId);
        if (optEntry.committed) {
          rollbackOptimisticProjectArchive(projId, optEntry);
          markArchiveVisualFeedback(`project:${projId}`);
        } else {
          restoreExitWrapStyles(wraps);
        }
        showToastWithoutDisruptingAnimations({
          tone: 'error',
          text: translateError(archRes?.error, 'error.archiveProjectFailed')
        });
        scheduleDeferredOrgSync();
        return archRes || { ok: false, error: 'ARCHIVE_PROJECT_FAILED' };
      } catch {
        const animState = archivingProjectStates.get(projId);
        if (animState && animState.opToken === opToken) {
          animState.cancelAnim?.();
          archivingProjectStates.delete(projId);
        }
        optimisticArchiveProjects.delete(projId);
        if (optEntry.committed) {
          rollbackOptimisticProjectArchive(projId, optEntry);
          markArchiveVisualFeedback(`project:${projId}`);
        } else {
          restoreExitWrapStyles(wraps);
        }
        showToastWithoutDisruptingAnimations({
          tone: 'error',
          text: t('error.archiveProjectFailed')
        });
        scheduleDeferredOrgSync();
        return { ok: false, error: 'ARCHIVE_PROJECT_FAILED' };
      }
    }

    // Headless / non-rAF environment: apply in-place pending state without tearing down DOM
    for (const wrapEl of wraps) {
      wrapEl.setAttribute?.('data-archiving', wantArchived ? 'archiving' : 'unarchiving');
      wrapEl.setAttribute?.('data-archive-phase', 'fading');
    }
    archivingProjectStates.set(projId, {
      targetArchived: wantArchived,
      phase: 'fading',
      opToken,
      cancelAnim: () => {}
    });

    try {
      const archRes = await reqPromise;
      archivingProjectStates.delete(projId);
      optimisticArchiveProjects.delete(projId);
      if (archRes?.ok) {
        applyLocalProjectArchiveResult(projId, wantArchived, archRes, { isOptimistic: false });
        render();
        scheduleDeferredOrgSync();
        return archRes;
      }
      restoreExitWrapStyles(wraps);
      toastBanner = { tone: 'error', text: translateError(archRes?.error, 'error.archiveProjectFailed') };
      render();
      scheduleDeferredOrgSync();
      return archRes || { ok: false, error: 'ARCHIVE_PROJECT_FAILED' };
    } catch {
      archivingProjectStates.delete(projId);
      optimisticArchiveProjects.delete(projId);
      restoreExitWrapStyles(wraps);
      toastBanner = { tone: 'error', text: t('error.archiveProjectFailed') };
      render();
      scheduleDeferredOrgSync();
      return { ok: false, error: 'ARCHIVE_PROJECT_FAILED' };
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', payload);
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', { action: 'upsert', id: groupId, name: clean });
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap();
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.renameGroupFailed') };
      render();
    }
    return res;
  }

  async function renameWorktree(worktreeId, name) {
    const clean = String(name ?? '').replace(/[\r\n\t]+/g, ' ').trim();
    if (clean.length > 80) {
      toastBanner = { tone: 'error', text: t('error.invalidWorktreeName') };
      render();
      return { ok: false, error: 'INVALID_WORKTREE_NAME' };
    }
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/worktree/rename', {
      worktreeId,
      name: clean
    });
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap({ orgOnly: true });
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.renameWorktreeFailed') };
      render();
    }
    return res;
  }

  async function updateGroupIcon(groupId, icon) {
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', { action: 'upsert', id: groupId, icon: icon || null });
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/project', {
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/project', {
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

  async function copyTextToClipboard(text, toastMessage = '') {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false };
    lastCopiedText = clean;
    try {
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(clean);
      } else if (doc?.createElement && doc?.body && typeof doc.execCommand === 'function') {
        const ta = doc.createElement('textarea');
        ta.value = clean;
        ta.style?.setProperty?.('position', 'fixed');
        ta.style?.setProperty?.('opacity', '0');
        doc.body.appendChild(ta);
        ta.select?.();
        doc.execCommand('copy');
        ta.remove?.();
      }
    } catch {
      // Clipboard API may be unavailable in headless tests; keep lastCopiedText + toast feedback
    }
    if (toastMessage) {
      toastBanner = { tone: 'info', text: toastMessage };
      render();
    }
    return { ok: true, text: clean };
  }

  async function copyProjectName(project) {
    const name = String(project?.name || project?.rootPath || project?.id || '').trim();
    if (!name) return { ok: false };
    lastCopiedProjectName = name;
    await copyTextToClipboard(name, t('toast.copiedProjectName', { name }));
    return { ok: true, name };
  }

  const pendingSessionActions = new Set();

  function applyLocalSessionArchiveResult(cid, nextArchived, res = null, { isOptimistic = false } = {}) {
    const nextRev = Number(res?.revision || 0);
    if (nextRev > orgState.revision) {
      orgState.revision = nextRev;
    }
    const target = orgState.sessions.find((s) => s.cascadeId === cid);
    const prevArchived = target ? Boolean(target.archived) : !nextArchived;
    if (res?.alreadyRemovedOnHost) {
      orgState.sessions = orgState.sessions.filter((s) => s.cascadeId !== cid);
    } else if (target) {
      target.archived = nextArchived;
      if (nextArchived) {
        target.pinned = false;
        target.archivedAt = target.archivedAt || new Date().toISOString();
      } else {
        delete target.archivedAt;
      }
    }
    if (nextArchived) {
      if (Array.isArray(orgState.pins?.sessions)) {
        orgState.pins = {
          ...orgState.pins,
          sessions: orgState.pins.sessions.filter((id) => id !== cid)
        };
      }
      if (activeSessionId === cid) {
        activeSessionId = null;
      }
      if (orgState.archivedSessions && typeof orgState.archivedSessions === 'object') {
        orgState.archivedSessions = {
          ...orgState.archivedSessions,
          [cid]: {
            archivedAt: new Date().toISOString(),
            projectId: target?.projectId || null,
            titleSnapshot: target?.title || target?.summary || ''
          }
        };
      }
    } else if (orgState.archivedSessions && typeof orgState.archivedSessions === 'object') {
      const nextMap = { ...orgState.archivedSessions };
      delete nextMap[cid];
      orgState.archivedSessions = nextMap;
    }

    if (!isOptimistic && optimisticArchiveSessions.size === 0 && Number.isFinite(Number(res?.archivedCount))) {
      orgState.archivedCount = Math.max(0, Number(res.archivedCount));
    } else if (prevArchived !== nextArchived) {
      orgState.archivedCount = Math.max(0, Number(orgState.archivedCount || 0) + (nextArchived ? 1 : -1));
    }
    lastBootstrapFingerprint = computeBootstrapFingerprint(orgState);
  }

  function rollbackOptimisticSessionArchive(cid, entry) {
    if (!entry?.committed) return;
    const snap = entry.prevSnapshot || {};
    const target = orgState.sessions.find((s) => s.cascadeId === cid);
    if (target) {
      target.archived = Boolean(snap.archived);
      target.pinned = Boolean(snap.pinned);
      if (snap.archivedAt) target.archivedAt = snap.archivedAt;
      else delete target.archivedAt;
    }
    if (snap.hadPin && Array.isArray(orgState.pins?.sessions) && !orgState.pins.sessions.includes(cid)) {
      orgState.pins = {
        ...orgState.pins,
        sessions: [...orgState.pins.sessions, cid]
      };
    }
    if (snap.wasActive && !activeSessionId) {
      activeSessionId = cid;
    }
    if (orgState.archivedSessions && typeof orgState.archivedSessions === 'object') {
      const nextMap = { ...orgState.archivedSessions };
      if (snap.archivedEntry) nextMap[cid] = { ...snap.archivedEntry };
      else delete nextMap[cid];
      orgState.archivedSessions = nextMap;
    }
    orgState.archivedCount = Math.max(
      0,
      Number(orgState.archivedCount || 0) + (entry.targetArchived ? -1 : 1)
    );
    lastBootstrapFingerprint = computeBootstrapFingerprint(orgState);
  }

  async function toggleSessionArchive(session) {
    const cid = String(session?.cascadeId || '').trim();
    if (!cid || pendingSessionActions.has(cid) || archivingSessionStates.has(cid)) return null;
    pendingSessionActions.add(cid);

    const targetSession = orgState.sessions.find((s) => s.cascadeId === cid) || session;
    const nextArchived = !targetSession.archived;
    const opToken = ++archiveOpSeq;
    const prevSnapshot = {
      archived: Boolean(targetSession.archived),
      pinned: Boolean(targetSession.pinned),
      archivedAt: targetSession.archivedAt || null,
      hadPin: Array.isArray(orgState.pins?.sessions) && orgState.pins.sessions.includes(cid),
      wasActive: activeSessionId === cid,
      archivedEntry: orgState.archivedSessions?.[cid] ? { ...orgState.archivedSessions[cid] } : null
    };

    dismissOpenMenusInDom();
    const wraps = findSessionWrapsInDom(cid);
    const hasBrowserRaf = typeof win?.requestAnimationFrame === 'function';
    const shouldAnimate = hasBrowserRaf && !prefersReducedMotion();

    const optEntry = {
      targetArchived: nextArchived,
      opToken,
      committed: false,
      prevSnapshot
    };
    optimisticArchiveSessions.set(cid, optEntry);

    const reqPromise = (/** @type {any} */ (ctx.bridge)).post('/session/archive', {
      cascadeId: cid,
      archived: nextArchived,
      stepCount: targetSession.stepCount || 0,
      isRunning: Boolean(targetSession.isRunning),
      projectId: targetSession.projectId || null,
      titleSnapshot: targetSession.title || targetSession.summary || ''
    });

    if (hasBrowserRaf) {
      let settledRes = null;
      const cancelAnim = startInPlaceExitAnimation(wraps, {
        targetArchived: nextArchived,
        gapPx: 1,
        durationMs: shouldAnimate ? archiveAnimationMs : 0,
        onCollapseStart: () => {
          const curAnim = archivingSessionStates.get(cid);
          if (curAnim && curAnim.opToken === opToken) {
            curAnim.phase = 'collapsing';
          }
        },
        onComplete: () => {
          const curAnim = archivingSessionStates.get(cid);
          if (!curAnim || curAnim.opToken !== opToken) return;
          archivingSessionStates.delete(cid);
          optEntry.committed = true;
          applyLocalSessionArchiveResult(cid, nextArchived, settledRes, { isOptimistic: !settledRes });
          markArchiveVisualFeedback(`session:${cid}`, { pulseSessions: nextArchived });
          if (hasActiveExitAnimations()) {
            for (const w of wraps) w.remove?.();
            if (targetSession?.projectId) {
              for (const pWrap of findProjectWrapsInDom(targetSession.projectId)) {
                const countEl = pWrap.querySelector?.('[data-node-type="project"] .agy-sb-count');
                if (countEl) {
                  const activeCount = orgState.sessions.filter((s) => !s.archived && s.projectId === targetSession.projectId).length;
                  countEl.textContent = String(activeCount);
                }
              }
            }
            needsPostAnimationFlush = true;
          } else {
            needsPostAnimationFlush = true;
            flushPostAnimationState();
          }
          scheduleDeferredOrgSync();
        }
      });
      archivingSessionStates.set(cid, {
        targetArchived: nextArchived,
        phase: 'preparing',
        opToken,
        cancelAnim
      });

      try {
        const res = await reqPromise;
        if (res?.ok) {
          settledRes = res;
          optimisticArchiveSessions.delete(cid);
          if (optEntry.committed) {
            const prevCount = orgState.archivedCount;
            applyLocalSessionArchiveResult(cid, nextArchived, res, { isOptimistic: false });
            if ((res.alreadyRemovedOnHost || orgState.archivedCount !== prevCount) && !hasActiveExitAnimations()) {
              render();
            }
          }
          scheduleDeferredOrgSync();
          return res;
        }

        const animState = archivingSessionStates.get(cid);
        if (animState && animState.opToken === opToken) {
          animState.cancelAnim?.();
          archivingSessionStates.delete(cid);
        }
        optimisticArchiveSessions.delete(cid);
        if (optEntry.committed) {
          rollbackOptimisticSessionArchive(cid, optEntry);
          markArchiveVisualFeedback(`session:${cid}`);
        } else {
          restoreExitWrapStyles(wraps);
        }
        showToastWithoutDisruptingAnimations({
          tone: 'error',
          text: translateError(res?.error, 'error.archiveSessionFailed')
        });
        if (res?.error === 'SESSION_NOT_FOUND') {
          await refreshBootstrap({ force: true });
        } else {
          scheduleDeferredOrgSync();
        }
        return res;
      } catch {
        const animState = archivingSessionStates.get(cid);
        if (animState && animState.opToken === opToken) {
          animState.cancelAnim?.();
          archivingSessionStates.delete(cid);
        }
        optimisticArchiveSessions.delete(cid);
        if (optEntry.committed) {
          rollbackOptimisticSessionArchive(cid, optEntry);
          markArchiveVisualFeedback(`session:${cid}`);
        } else {
          restoreExitWrapStyles(wraps);
        }
        showToastWithoutDisruptingAnimations({
          tone: 'error',
          text: t('error.archiveSessionFailed')
        });
        scheduleDeferredOrgSync();
        return null;
      } finally {
        pendingSessionActions.delete(cid);
      }
    }

    // Headless / non-rAF environment: apply in-place pending state without tearing down DOM
    for (const wrapEl of wraps) {
      wrapEl.setAttribute?.('data-archiving', nextArchived ? 'archiving' : 'unarchiving');
      wrapEl.setAttribute?.('data-archive-phase', 'fading');
    }
    archivingSessionStates.set(cid, {
      targetArchived: nextArchived,
      phase: 'fading',
      opToken,
      cancelAnim: () => {}
    });

    try {
      const res = await reqPromise;
      archivingSessionStates.delete(cid);
      optimisticArchiveSessions.delete(cid);
      if (res?.ok) {
        applyLocalSessionArchiveResult(cid, nextArchived, res, { isOptimistic: false });
        render();
        scheduleDeferredOrgSync();
      } else {
        restoreExitWrapStyles(wraps);
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.archiveSessionFailed') };
        render();
        if (res?.error === 'SESSION_NOT_FOUND') {
          await refreshBootstrap({ force: true });
        } else {
          scheduleDeferredOrgSync();
        }
      }
      return res;
    } catch {
      archivingSessionStates.delete(cid);
      optimisticArchiveSessions.delete(cid);
      restoreExitWrapStyles(wraps);
      toastBanner = { tone: 'error', text: t('error.archiveSessionFailed') };
      render();
      scheduleDeferredOrgSync();
      return null;
    } finally {
      pendingSessionActions.delete(cid);
    }
  }

  async function deleteSessionAction(session) {
    const cid = String(session?.cascadeId || '').trim();
    if (!cid || pendingSessionActions.has(cid)) return null;
    pendingSessionActions.add(cid);
    try {
      const delRes = await (/** @type {any} */ (ctx.bridge)).post('/session/delete', { cascadeId: cid });
      if (delRes?.ok) {
        if (activeSessionId === cid) {
          activeSessionId = null;
        }
        await refreshBootstrap({ force: true });
      } else if (delRes?.canFallbackLocalHide) {
        toastBanner = {
          tone: 'warn',
          text: t('error.hostDeleteUnavailable'),
          localHideCascadeId: cid
        };
        render();
      } else {
        toastBanner = { tone: 'error', text: translateError(delRes?.error, 'error.deleteSessionFailed') };
        render();
      }
      return delRes;
    } catch {
      toastBanner = { tone: 'error', text: t('error.deleteSessionFailed') };
      render();
      return null;
    } finally {
      pendingSessionActions.delete(cid);
    }
  }

  async function renameSession(cascadeId, title) {
    const clean = String(title || '').trim();
    if (!clean || clean.length > 200) {
      toastBanner = { tone: 'error', text: t('error.invalidSessionTitle') };
      render();
      return { ok: false, error: 'INVALID_SESSION_TITLE' };
    }
    const res = await (/** @type {any} */ (ctx.bridge)).post('/session/rename', { cascadeId, title: clean });
    if (res?.ok) {
      inlineDialog = null;
      await refreshBootstrap({ force: true });
    } else {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.renameSessionFailed') };
      render();
    }
    return res;
  }

  async function toggleSessionUnread(session) {
    if (!session?.cascadeId) return { ok: false };
    const nextUnread = !session.unread;
    session.unread = nextUnread;
    const route = nextUnread ? '/session/mark-unread' : '/session/mark-read';
    const res = await (/** @type {any} */ (ctx.bridge)).post(route, {
      cascadeId: session.cascadeId,
      stepCount: session.stepCount || 0
    });
    await refreshBootstrap();
    return res;
  }

  async function openSessionSplit(session, mode = 'right') {
    openMenuKey = null;
    openSubmenuKey = null;
    if (!session?.cascadeId) return { ok: false };
    if (mode === 'pc-web' && orgState.pcWebUrl) {
      const targetUrl = `${orgState.pcWebUrl.replace(/\/+$/, '')}/?session=${encodeURIComponent(session.cascadeId)}`;
      try { win?.open?.(targetUrl, '_blank', 'noopener,noreferrer'); } catch {}
      render();
      return { ok: true, mode: 'pc-web', url: targetUrl };
    }
    if (mode === 'right') {
      const matchedRow = findNativeSessionRow(session);
      if (matchedRow && typeof matchedRow.querySelector === 'function') {
        const splitBtn = matchedRow.querySelector(
          '[data-testid*="split"], [data-action*="split"], button[aria-label*="Split"], button[aria-label*="split"], button[aria-label*="分屏"], button[aria-label*="拆分"], button[aria-label*="分割"], button[aria-label*="분할"], button[aria-label*="Dividir"], button[aria-label*="Dividi"], button[aria-label*="Teilen"], button[aria-label*="Scinder"], button[aria-label*="Разделить"]'
        );
        if (splitBtn && typeof splitBtn.click === 'function') {
          try {
            splitBtn.click();
            render();
            return { ok: true, mode: 'native-split' };
          } catch {}
        }
      }
      const hostDomAny = /** @type {any} */ (ctx?.hostDom);
      if (typeof hostDomAny?.openSessionSplit === 'function') {
        try {
          const splitRes = await hostDomAny.openSessionSplit(session.cascadeId);
          if (splitRes?.ok !== false) {
            render();
            return { ok: true, mode: 'host-split' };
          }
        } catch {}
      }
    }
    const targetPath = session.worktreePath || normalizePathForCompare(session.workspaceUri || '');
    if (targetPath) {
      const winRes = await openWorkspaceWindow(targetPath);
      if (winRes?.ok) {
        toastBanner = { tone: 'info', text: t('toast.splitFallbackWindow') };
        render();
      }
      return winRes;
    }
    toastBanner = { tone: 'warn', text: t('toast.splitUnavailable') };
    render();
    return { ok: false, error: 'SPLIT_UNAVAILABLE' };
  }

  async function revealInFinder(targetPath) {
    const res = await (/** @type {any} */ (ctx.bridge)).post('/workspace/reveal', { path: targetPath });
    if (!res || res.ok === false) {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.revealInFinderFailed') };
      render();
    }
    return res;
  }

  async function requestDeleteGroup(group, memberProjects = []) {
    openMenuKey = null;
    if (memberProjects.length === 0) {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', { action: 'delete', id: group.id });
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', { action: 'delete', id: groupId });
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', {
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
    const res = await (/** @type {any} */ (ctx.bridge)).post('/workspace/open-window', { path: targetPath });
    if (!res || res.ok === false) {
      toastBanner = { tone: 'error', text: translateError(res?.error, 'error.openWindowFailed') };
      render();
    }
    return res;
  }

  function getComposerRootEl() {
    return ctx?.anchors?.query?.('composer.root')
      || doc?.querySelector?.('.surface-composer, [data-testid="agent-input-box"], .agy-composer-footer')
      || null;
  }

  function isVisibleDomEl(el) {
    if (!el) return false;
    if (el.disabled) return false;
    if (el.getAttribute?.('aria-hidden') === 'true') return false;
    if (el.style?.display === 'none' || el.style?.visibility === 'hidden') return false;
    return true;
  }

  function getAllComposerEditorEls() {
    const out = [];
    const seen = new Set();
    const push = (el) => {
      if (!el || seen.has(el) || isInsideOwnSidebarUi(el)) return;
      seen.add(el);
      out.push(el);
    };
    const anchored = ctx?.anchors?.query?.('composer.editor');
    if (anchored) push(anchored);
    if (typeof doc?.querySelectorAll === 'function') {
      try {
        const list = doc.querySelectorAll('.surface-composer [data-lexical-editor="true"], .surface-composer [contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"]');
        for (const el of Array.from(list || [])) push(el);
      } catch {}
    }
    if (out.length === 0) {
      const single = doc?.querySelector?.('.surface-composer [data-lexical-editor="true"], .surface-composer [contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"]');
      if (single) push(single);
    }
    return out;
  }

  function getComposerEditorEl() {
    const all = getAllComposerEditorEls();
    if (all.length === 0) return null;
    const active = doc?.activeElement;
    if (active) {
      const focused = all.find((el) => el === active || (typeof el.contains === 'function' && el.contains(active)));
      if (focused) return focused;
    }
    return all.find((el) => isVisibleDomEl(el) && readNormalizedComposerText(el))
      || all.find((el) => isVisibleDomEl(el))
      || all[0];
  }

  function parseDataUrlImage(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
    const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
    if (!m || !m[2]) return null;
    const mimeType = String(m[1] || 'image/png').trim();
    const inlineData = m[2].replace(/\s+/g, '');
    if (!inlineData) return null;
    return {
      key: `${mimeType}:${inlineData.length}:${inlineData.slice(0, 48)}`,
      mimeType,
      inlineData,
      dataUrl
    };
  }

  function readBlobAsImageAttachment(blob, fallbackName = '') {
    if (!blob) return Promise.resolve(null);
    const FileReaderCtor = win?.FileReader || globalThis.FileReader;
    if (typeof FileReaderCtor === 'function') {
      return new Promise((resolve) => {
        try {
          const reader = new FileReaderCtor();
          reader.onload = () => {
            const parsed = parseDataUrlImage(typeof reader.result === 'string' ? reader.result : '');
            resolve(parsed ? { ...parsed, name: fallbackName || blob.name || '' } : null);
          };
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        } catch {
          resolve(null);
        }
      });
    }
    if (typeof blob.arrayBuffer === 'function') {
      return blob.arrayBuffer().then((buf) => {
        const mimeType = String(blob.type || 'image/png').trim() || 'image/png';
        const BufferCtor = /** @type {any} */ (globalThis).Buffer;
        const inlineData = typeof BufferCtor !== 'undefined'
          ? BufferCtor.from(buf).toString('base64')
          : '';
        if (!inlineData) return null;
        return {
          key: `${mimeType}:${inlineData.length}:${inlineData.slice(0, 48)}`,
          mimeType,
          inlineData,
          dataUrl: `data:${mimeType};base64,${inlineData}`,
          name: fallbackName || blob.name || ''
        };
      }).catch(() => null);
    }
    return Promise.resolve(null);
  }

  function pushUniqueDraftAttachment(att) {
    if (!att || !att.inlineData) return;
    if (draftAttachments.length >= 12) return;
    if (draftAttachments.some((x) => x.key === att.key)) return;
    draftAttachments.push(att);
  }

  function captureFilesToDraftAttachments(fileList) {
    if (!fileList || !fileList.length) return;
    for (const file of Array.from(fileList)) {
      if (!file) continue;
      const mime = String(file.type || '').toLowerCase();
      const name = String(file.name || '');
      const looksLikeImg = mime.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|bmp|heic|avif)$/i.test(name);
      if (!looksLikeImg) continue;
      const p = readBlobAsImageAttachment(file, name).then((att) => {
        if (att) pushUniqueDraftAttachment(att);
      });
      draftPendingReads.push(p);
      p.finally(() => {
        draftPendingReads = draftPendingReads.filter((item) => item !== p);
      });
    }
  }

  function findComposerAttachmentImgEls() {
    const root = getComposerRootEl();
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const imgs = Array.from(root.querySelectorAll('img') || []);
    return imgs.filter((img) => {
      const src = String(img?.getAttribute?.('src') || img?.src || '').trim();
      if (!src) return false;
      if (src.startsWith('data:image/') || src.startsWith('blob:')) return true;
      if (img.closest?.('[data-testid*="attachment"], [data-testid*="image"], [data-testid*="preview"], [class*="attachment"], [class*="preview"]')) {
        return true;
      }
      return false;
    });
  }

  function hasPendingDraftImages() {
    return draftAttachments.length > 0
      || draftPendingReads.length > 0
      || findComposerAttachmentImgEls().length > 0;
  }

  async function extractImageFromImgEl(img) {
    const src = String(img?.getAttribute?.('src') || img?.src || '').trim();
    if (!src) return null;
    if (src.startsWith('data:image/')) {
      return parseDataUrlImage(src);
    }
    if (src.startsWith('blob:') && typeof globalThis.fetch === 'function') {
      try {
        const resp = await globalThis.fetch(src);
        if (resp?.ok && typeof resp.blob === 'function') {
          const blob = await resp.blob();
          const att = await readBlobAsImageAttachment(blob);
          if (att) return att;
        }
      } catch {}
    }
    try {
      if (doc?.createElement && img.complete && Number(img.naturalWidth) > 0 && Number(img.naturalHeight) > 0) {
        const canvas = doc.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const c2d = canvas.getContext?.('2d');
        if (c2d && typeof c2d.drawImage === 'function') {
          c2d.drawImage(img, 0, 0);
          const dataUrl = canvas.toDataURL('image/png');
          return parseDataUrlImage(dataUrl);
        }
      }
    } catch {}
    return null;
  }

  async function collectDraftImages(explicitImages = null) {
    if (draftPendingReads.length > 0) {
      await Promise.allSettled([...draftPendingReads]);
    }
    const collected = [];
    const seen = new Set();
    const addImg = (item) => {
      if (!item) return;
      let norm = null;
      if (typeof item.inlineData === 'string' && item.inlineData.trim()) {
        const mimeType = String(item.mimeType || item.mime || 'image/png').trim() || 'image/png';
        const inlineData = item.inlineData.trim();
        norm = { key: `${mimeType}:${inlineData.length}:${inlineData.slice(0, 48)}`, mimeType, inlineData };
      } else if (typeof item.dataUrl === 'string') {
        norm = parseDataUrlImage(item.dataUrl);
      }
      if (!norm || seen.has(norm.key)) return;
      seen.add(norm.key);
      collected.push({ mimeType: norm.mimeType, inlineData: norm.inlineData });
    };

    if (Array.isArray(explicitImages)) {
      for (const item of explicitImages) addImg(item);
    }

    const domImgEls = findComposerAttachmentImgEls();
    const domExtracted = [];
    for (const imgEl of domImgEls) {
      const att = await extractImageFromImgEl(imgEl);
      if (att) domExtracted.push(att);
    }

    if (domExtracted.length > 0) {
      for (const att of domExtracted) addImg(att);
    } else {
      for (const att of draftAttachments) addImg(att);
    }
    return collected;
  }

  function clearComposerAttachments() {
    draftAttachments = [];
    draftPendingReads = [];
    const root = getComposerRootEl();
    if (!root || typeof root.querySelectorAll !== 'function') return;
    try {
      const removeBtns = root.querySelectorAll(
        '[data-testid*="remove-attachment"], [data-testid*="remove-image"], [data-testid*="attachment"] button, [data-testid*="image-preview"] button'
      );
      for (const btn of Array.from(removeBtns || [])) {
        const label = String(btn.getAttribute?.('aria-label') || btn.getAttribute?.('title') || btn.textContent || '').toLowerCase();
        if (!label || /remove|delete|close|clear|移除|删除|关闭|×|✕/.test(label)) {
          try { /** @type {HTMLElement} */ (btn).click?.(); } catch {}
        }
      }
    } catch {}
  }

  function getAllComposerSendButtonEls() {
    const out = [];
    const seen = new Set();
    const push = (el) => {
      if (!el || seen.has(el) || isInsideOwnSidebarUi(el)) return;
      seen.add(el);
      out.push(el);
    };
    const anchored = ctx?.anchors?.query?.('composer.sendButton');
    if (anchored) push(anchored);
    const selectors = '.surface-composer [data-testid="input-send-button"], .surface-composer [data-testid="send-button"], .surface-composer .agy-send-button, [data-testid="input-send-button"], [data-testid="send-button"], .agy-send-button';
    if (typeof doc?.querySelectorAll === 'function') {
      try {
        for (const el of Array.from(doc.querySelectorAll(selectors) || [])) push(el);
      } catch {}
    }
    if (out.length === 0) {
      const single = doc?.querySelector?.(selectors);
      if (single) push(single);
    }
    return out;
  }

  function getComposerSendButtonEl() {
    const all = getAllComposerSendButtonEls();
    if (all.length === 0) return null;
    return all.find((el) => isVisibleDomEl(el)) || all[0];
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
      'button[aria-label*="モデル"]',
      'button[aria-label*="모델"]',
      'button[aria-label*="Modèle"]',
      'button[aria-label*="modèle"]',
      'button[aria-label*="Модель"]',
      'button[aria-label*="модель"]',
      '[role="button"][aria-label*="Model"]',
      '[role="button"][aria-label*="model"]',
      '[role="button"][aria-label*="模型"]',
      '[aria-haspopup="menu"][aria-label*="Model"]',
      '[aria-haspopup="menu"][aria-label*="model"]',
      '[aria-haspopup="menu"][aria-label*="模型"]',
      '[aria-haspopup="listbox"][aria-label*="Model"]',
      '[aria-haspopup="listbox"][aria-label*="model"]',
      '[aria-haspopup="listbox"][aria-label*="模型"]'
    ];
    const genericLabels = new Set([
      'model', 'select model', 'switch model', 'change model',
      '模型', '选择模型', '切换模型', '更改模型', '選取模型', '變更模型',
      'モデル', 'モデルを選択', 'モデルを変更',
      '모델', '모델 선택', '모델 변경',
      'modelo', 'seleccionar modelo', 'cambiar modelo',
      'modèle', 'sélectionner un modèle', 'modifier le modèle',
      'modell', 'modell auswählen', 'modell ändern',
      'modello', 'seleziona modello', 'cambia modello',
      'модель', 'выбрать модель', 'изменить модель'
    ]);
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
            .replace(/^(?:select\s+model|switch\s+model|change\s+model|model|选择模型|切换模型|更改模型|選取模型|變更模型|模型|モデルを選択|モデルを変更|モデル|모델 선택|모델 변경|모델|seleccionar modelo|cambiar modelo|modelo|sélectionner un modèle|modifier le modèle|modèle|modell auswählen|modell ändern|modell|seleziona modello|cambia modello|modello|выбрать модель|изменить модель|модель)\s*[:：\-]?\s*/i, '')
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

  function normalizeComposerCompareText(raw) {
    return String(raw ?? '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\r\n?/g, '\n')
      .trim();
  }

  function recordSubmittedComposerText(rawText) {
    const norm = normalizeComposerCompareText(rawText);
    if (!norm) return;
    lastSubmittedComposerText = norm;
    lastSubmittedAtMs = Date.now();
    hasUnsentComposerEdit = false;
    const existingIdx = recentSubmittedTexts.indexOf(norm);
    if (existingIdx >= 0) recentSubmittedTexts.splice(existingIdx, 1);
    recentSubmittedTexts.push(norm);
    if (recentSubmittedTexts.length > 10) {
      recentSubmittedTexts.splice(0, recentSubmittedTexts.length - 10);
    }
  }

  function clearComposerGuardTimers() {
    composerClearGuardSeq += 1;
    for (const tid of composerGuardTimers) {
      clearTimeout(tid);
    }
    composerGuardTimers.clear();
  }

  function getRecentSentUserMessageTexts(limit = 5) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    let nodes = [];
    try {
      nodes = Array.from(doc.querySelectorAll('[data-testid="user-message"]') || []);
    } catch {
      nodes = [];
    }
    if (nodes.length === 0) return [];
    const results = [];
    for (let i = nodes.length - 1; i >= 0 && results.length < limit; i -= 1) {
      const el = nodes[i];
      if (!el) continue;
      if (typeof el.closest === 'function' && el.closest('.surface-composer, [data-testid="agent-input-box"], #agy-sidebar-enhanced-root')) {
        continue;
      }
      const raw = typeof el.innerText === 'string' && el.innerText.length > 0
        ? el.innerText
        : (el.textContent || '');
      const norm = normalizeComposerCompareText(raw);
      if (norm && !results.includes(norm)) {
        results.push(norm);
      }
    }
    return results;
  }

  function isComposerTextStaleSubmitted(rawText, recentDomUserMsgs = []) {
    const norm = normalizeComposerCompareText(rawText);
    if (!norm) return false;
    // Latest sent message visible in the active conversation DOM is always treated as already-sent
    // even if the sidebar plugin was reloaded or submission happened via another shortcut/plugin.
    if (Array.isArray(recentDomUserMsgs) && recentDomUserMsgs.length > 0 && recentDomUserMsgs[0] === norm) {
      return true;
    }
    if (!hasUnsentComposerEdit) {
      if (lastSubmittedComposerText && norm === lastSubmittedComposerText) {
        return true;
      }
      if (recentSubmittedTexts.includes(norm)) {
        return true;
      }
      if (Array.isArray(recentDomUserMsgs) && recentDomUserMsgs.includes(norm)) {
        return true;
      }
    }
    return false;
  }

  function readNormalizedComposerText(editor) {
    if (!editor) return '';
    const raw = (typeof editor.__lexicalTextContent === 'string' && editor.__lexicalTextContent.length > 0
      ? editor.__lexicalTextContent
      : (typeof editor.innerText === 'string' && editor.innerText.length > 0
        ? editor.innerText
        : (editor.textContent || editor.value || '')));
    const clean = normalizeComposerCompareText(raw);
    if (!clean) return '';
    const placeholder = normalizeComposerCompareText(
      editor.getAttribute?.('aria-placeholder')
      || editor.getAttribute?.('placeholder')
      || editor.getAttribute?.('data-placeholder')
      || ''
    );
    if (placeholder && clean === placeholder) return '';
    return clean;
  }

  function dispatchComposerSelectionChange() {
    const EventCtor = win?.Event || globalThis.Event;
    if (typeof EventCtor !== 'function' || typeof doc?.dispatchEvent !== 'function') return;
    try {
      doc.dispatchEvent(new EventCtor('selectionchange'));
    } catch {}
  }

  function clearComposerEditorOnce(editor, { allowDomReset = true } = {}) {
    if (!editor) return;
    isProgrammaticComposerMutate = true;
    try {
      if (typeof editor.focus === 'function') {
        try { editor.focus(); } catch {}
      }
      const tag = String(editor.tagName || '').toUpperCase();
      const isFormInput = tag === 'INPUT' || tag === 'TEXTAREA';
      const hasExecCommand = !isFormInput && typeof doc?.execCommand === 'function';
      if (hasExecCommand) {
        try {
          const sel = win?.getSelection?.() || doc?.getSelection?.();
          if (sel && typeof doc.createRange === 'function') {
            const range = doc.createRange();
            range.selectNodeContents(editor);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          doc.execCommand('selectAll', false, null);
          dispatchComposerSelectionChange();
          doc.execCommand('delete', false, null);
        } catch {}
      }
      if (readNormalizedComposerText(editor)) {
        const InputEventCtor = win?.InputEvent || globalThis.InputEvent;
        if (typeof InputEventCtor === 'function' && typeof editor.dispatchEvent === 'function') {
          try {
            editor.dispatchEvent(new InputEventCtor('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'deleteContentBackward'
            }));
          } catch {}
        }
      }
      if (readNormalizedComposerText(editor)) {
        const KeyboardEventCtor = win?.KeyboardEvent || globalThis.KeyboardEvent;
        if (typeof KeyboardEventCtor === 'function' && typeof editor.dispatchEvent === 'function') {
          try {
            editor.dispatchEvent(new KeyboardEventCtor('keydown', {
              key: 'Backspace',
              code: 'Backspace',
              keyCode: 8,
              which: 8,
              bubbles: true,
              cancelable: true
            }));
          } catch {}
        }
      }
      if ('value' in editor && typeof editor.value === 'string') {
        editor.value = '';
      }
      if (allowDomReset && !hasExecCommand && readNormalizedComposerText(editor)) {
        if (typeof editor.__lexicalTextContent === 'string') {
          try { editor.__lexicalTextContent = ''; } catch {}
        }
        editor.textContent = '';
      }
    } catch {
      if (allowDomReset) {
        try {
          if ('value' in editor && typeof editor.value === 'string') editor.value = '';
          if (typeof editor.__lexicalTextContent === 'string') {
            try { editor.__lexicalTextContent = ''; } catch {}
          }
          editor.textContent = '';
        } catch {}
      }
    } finally {
      isProgrammaticComposerMutate = false;
    }
  }

  function scheduleComposerClearGuard({ expectedTexts = [], draftId = null } = {}) {
    clearComposerGuardTimers();
    const expectedSet = new Set(
      (Array.isArray(expectedTexts) ? expectedTexts : [expectedTexts])
        .map((t) => normalizeComposerCompareText(t))
        .filter(Boolean)
    );
    if (lastSubmittedComposerText) expectedSet.add(lastSubmittedComposerText);
    for (const prev of recentSubmittedTexts) expectedSet.add(prev);
    if (expectedSet.size === 0) return;

    const seq = composerClearGuardSeq;
    const delays = [18, 60, 150];
    delays.forEach((delayMs, idx) => {
      const tid = setTimeout(() => {
        composerGuardTimers.delete(tid);
        if (disposed || seq !== composerClearGuardSeq || hasUnsentComposerEdit) return;
        if (draftId && (!draftSession || draftSession.draftId !== draftId)) return;
        const ed = getComposerEditorEl();
        if (!ed) return;
        const curText = readNormalizedComposerText(ed);
        if (!curText) return;
        const shouldClear = expectedSet.has(curText)
          || (lastSubmittedComposerText && curText === lastSubmittedComposerText)
          || recentSubmittedTexts.includes(curText);
        if (!shouldClear) return;
        const isLastAttempt = idx === delays.length - 1;
        clearComposerEditorOnce(ed, { allowDomReset: isLastAttempt });
        if (isLastAttempt && readNormalizedComposerText(ed)) {
          isProgrammaticComposerMutate = true;
          try {
            if (typeof ed.__lexicalTextContent === 'string') {
              try { ed.__lexicalTextContent = ''; } catch {}
            }
            ed.textContent = '';
          } catch {} finally {
            isProgrammaticComposerMutate = false;
          }
        }
      }, delayMs);
      composerGuardTimers.add(tid);
    });
  }

  function clearComposerEditor(editor, { guardExpectedTexts = [], draftId = null } = {}) {
    if (!editor) return;
    const before = readNormalizedComposerText(editor);
    clearComposerEditorOnce(editor, { allowDomReset: typeof doc?.execCommand !== 'function' });
    const list = [
      ...(Array.isArray(guardExpectedTexts) ? guardExpectedTexts : [guardExpectedTexts]),
      before
    ].filter(Boolean);
    if (readNormalizedComposerText(editor) || list.length > 0) {
      scheduleComposerClearGuard({
        expectedTexts: list,
        draftId
      });
    }
  }

  function setComposerEditorText(editor, text) {
    const clean = String(text || '');
    if (!editor || !clean) return;
    clearComposerGuardTimers();
    isProgrammaticComposerMutate = true;
    try {
      if (typeof editor.focus === 'function') {
        try { editor.focus(); } catch {}
      }
      const tag = String(editor.tagName || '').toUpperCase();
      const isFormInput = tag === 'INPUT' || tag === 'TEXTAREA';
      let inserted = false;
      if (!isFormInput && typeof doc?.execCommand === 'function') {
        try {
          inserted = Boolean(doc.execCommand('insertText', false, clean));
        } catch {
          inserted = false;
        }
      }
      if (!inserted || !readNormalizedComposerText(editor)) {
        if (isFormInput && 'value' in editor) {
          editor.value = clean;
        } else {
          editor.textContent = clean;
        }
      }
    } catch {} finally {
      isProgrammaticComposerMutate = false;
    }
  }

  function unbindDraftComposerListeners() {
    if (typeof draftComposerCleanup === 'function') {
      try { draftComposerCleanup(); } catch {}
      draftComposerCleanup = null;
    }
  }

  function clearDraftTransientExpansions(draft) {
    if (!draft) return;
    if (draft.groupId) {
      transientExpandedIds.delete(`group:${draft.groupId}`);
    }
    if (draft.projectId) {
      transientExpandedIds.delete(`project:${draft.projectId}`);
      const proj = orgState.projects.find((p) => p.id === draft.projectId);
      if (proj?.groupId) transientExpandedIds.delete(`group:${proj.groupId}`);
    }
    if (draft.worktreeId) {
      transientExpandedIds.delete(`worktree:${draft.worktreeId}`);
    }
  }

  function clearDraftSyncTimers() {
    draftSyncSeq += 1;
    for (const tid of draftSyncTimers) {
      clearTimeout(tid);
    }
    draftSyncTimers.clear();
  }

  function removeDraftTargetBar() {
    if (draftTargetHostEl) {
      try { draftTargetHostEl.remove?.(); } catch {}
      draftTargetHostEl = null;
      draftTargetShadowRoot = null;
    }
  }

  function renderDraftTargetBar() {
    if (disposed || !draftSession) {
      removeDraftTargetBar();
      return;
    }
    const composerRoot = getComposerRootEl();
    if (!composerRoot || !composerRoot.parentElement) {
      removeDraftTargetBar();
      return;
    }

    if (!draftTargetHostEl) {
      draftTargetHostEl = doc.createElement('div');
      draftTargetHostEl.id = 'agy-sidebar-draft-target-root';
      draftTargetHostEl.setAttribute('data-agy-plugin', 'agy-daddy.sidebar');
      if (typeof draftTargetHostEl.attachShadow === 'function') {
        draftTargetShadowRoot = draftTargetHostEl.attachShadow({ mode: 'open' });
      } else {
        draftTargetShadowRoot = draftTargetHostEl;
      }
      if (draftTargetShadowRoot) {
        const styleEl = doc.createElement('style');
        styleEl.textContent = DRAFT_TARGET_SHADOW_CSS;
        draftTargetShadowRoot.appendChild(styleEl);
      }
    }

    const themeAttr = doc?.documentElement?.getAttribute?.('data-agy-theme');
    if (themeAttr) {
      draftTargetHostEl.setAttribute('data-agy-theme', themeAttr);
    } else {
      draftTargetHostEl.removeAttribute?.('data-agy-theme');
    }

    if (draftTargetHostEl.parentElement !== composerRoot.parentElement || draftTargetHostEl.nextSibling !== composerRoot) {
      try {
        if (typeof composerRoot.parentElement.insertBefore === 'function') {
          composerRoot.parentElement.insertBefore(draftTargetHostEl, composerRoot);
        } else {
          composerRoot.parentElement.appendChild(draftTargetHostEl);
        }
      } catch {
        return;
      }
    }

    const root = draftTargetShadowRoot;
    if (!root) return;
    const prevBar = root.querySelector?.('.agy-sb-draft-bar');
    if (prevBar) {
      try { prevBar.remove?.(); } catch {}
    }

    const bar = buildEl('div', 'agy-sb-draft-bar');
    bar.setAttribute('data-draft-id', draftSession.draftId);
    bar.setAttribute('data-draft-status', draftSession.status);
    const isBoundOverride = Boolean(draftSession.isLinkedWorktree && !draftSession.nativeWorktreeSynced);
    bar.setAttribute('data-bound-override', isBoundOverride ? 'true' : 'false');
    bar.setAttribute('title', t('draft.targetBoundHint'));

    const chips = buildEl('div', 'agy-sb-draft-chips');
    const prefix = buildEl(
      'span',
      'agy-sb-draft-prefix',
      draftSession.status === 'committing' ? t('draft.targetCreating') : t('draft.targetLabel')
    );
    chips.appendChild(prefix);

    const makeChip = (kind, iconSvg, text, titleText) => {
      const chip = buildEl('span', 'agy-sb-draft-chip');
      chip.setAttribute('data-chip', kind);
      if (titleText) chip.setAttribute('title', titleText);
      const ic = buildIconEl('span', 'agy-sb-draft-chip-icon', iconSvg);
      chip.appendChild(ic);
      chip.appendChild(buildEl('span', 'agy-sb-draft-chip-text', text));
      return chip;
    };

    const projLabel = String(draftSession.projectName || basenameOfLocalPath(draftSession.worktreePath) || '').trim();
    if (projLabel) {
      chips.appendChild(makeChip('project', ICON_FOLDER_SVG, projLabel, projLabel));
    }

    if (draftSession.worktreePath || draftSession.worktreeId || draftSession.nativeEnvironmentName) {
      const wtLabel = draftSession.isLinkedWorktree
        ? (draftSession.nativeEnvironmentName || basenameOfLocalPath(draftSession.worktreePath) || draftSession.worktreePath)
        : t('draft.targetMainWorktree');
      if (wtLabel) {
        chips.appendChild(makeChip('worktree', ICON_WORKTREE_SVG, wtLabel, draftSession.worktreePath || wtLabel));
      }
    }

    if (draftSession.branch) {
      chips.appendChild(makeChip('branch', ICON_BRANCH_SVG, draftSession.branch, t('wt.branchTitle', { branch: draftSession.branch })));
    }

    bar.appendChild(chips);

    if (draftSession.status !== 'committing') {
      const dismissBtn = buildIconEl('button', 'agy-sb-draft-dismiss', ICON_CLOSE_SVG);
      dismissBtn.type = 'button';
      dismissBtn.setAttribute('data-action', 'dismiss-draft-target');
      dismissBtn.setAttribute('title', t('action.dismissDraft'));
      dismissBtn.setAttribute('aria-label', t('action.dismissDraft'));
      dismissBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        cancelDraftSession();
      });
      bar.appendChild(dismissBtn);
    }

    root.appendChild(bar);
  }

  function cancelDraftSession({ silent = false } = {}) {
    if (!draftSession) return { ok: true, hadDraft: false };
    const prevDraft = draftSession;
    clearComposerGuardTimers();
    clearDraftSyncTimers();
    draftSession = null;
    clearDraftTransientExpansions(prevDraft);
    draftAttachments = [];
    draftPendingReads = [];
    unbindDraftComposerListeners();
    removeDraftTargetBar();
    if (!silent) {
      render();
    }
    return { ok: true, hadDraft: true };
  }

  async function commitDraftSession(rawMessage, { clearEditor = false, editorEl = null, images: explicitImages = null } = {}) {
    if (!draftSession) {
      return { ok: false, error: 'NO_ACTIVE_DRAFT' };
    }
    if (draftSession.status === 'committing') {
      return { ok: false, error: 'DRAFT_COMMIT_IN_PROGRESS' };
    }
    const message = String(rawMessage || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const images = await collectDraftImages(explicitImages);
    if (!message && images.length === 0) {
      return { ok: false, error: 'EMPTY_INITIAL_MESSAGE' };
    }

    const currentDraft = draftSession;
    const committingDraftId = currentDraft.draftId;
    clearDraftSyncTimers();
    currentDraft.status = 'committing';
    renderDraftTargetBar();
    render();

    const selectedModelLabel = readComposerSelectedModelLabel();

    const res = await (/** @type {any} */ (ctx.bridge)).post('/session/create', {
      ...(currentDraft.projectId ? { projectId: currentDraft.projectId } : {}),
      ...(currentDraft.groupId ? { groupId: currentDraft.groupId } : {}),
      ...(currentDraft.targetScope ? { targetScope: currentDraft.targetScope } : {}),
      ...(currentDraft.nativeProjectId ? { nativeProjectId: currentDraft.nativeProjectId } : {}),
      ...(currentDraft.parentNativeProjectId ? { parentNativeProjectId: currentDraft.parentNativeProjectId } : {}),
      ...(currentDraft.nativeEnvironmentId ? { nativeEnvironmentId: currentDraft.nativeEnvironmentId } : {}),
      ...(currentDraft.worktreePath ? { worktreePath: currentDraft.worktreePath } : {}),
      ...(currentDraft.workspaceUri ? { workspaceUri: currentDraft.workspaceUri } : {}),
      ...(currentDraft.branch ? { branch: currentDraft.branch } : {}),
      ...(selectedModelLabel ? { modelLabel: selectedModelLabel } : {}),
      ...(images.length > 0 ? { images } : {}),
      initialMessage: message,
      requireInitialMessage: true
    });

    if (!res || res.ok === false || !res.cascadeId) {
      if (draftSession && draftSession.draftId === committingDraftId) {
        draftSession.status = 'draft';
        renderDraftTargetBar();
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
    clearDraftTransientExpansions(currentDraft);
    unbindDraftComposerListeners();
    removeDraftTargetBar();

    recordSubmittedComposerText(message);

    if (clearEditor && editorEl) {
      clearComposerEditor(editorEl, { guardExpectedTexts: [message] });
    }
    if (clearEditor || images.length > 0) {
      clearComposerAttachments();
    }

    pendingTitleSessions.set(res.cascadeId, Date.now() + PENDING_TITLE_TTL_MS);

    manualCollapseOverrides.clear();
    activeSessionId = res.cascadeId;
    syncAutoExpandActiveWorktree();
    await refreshBootstrap({ force: true });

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

    if (clearEditor) {
      const edAfter = getComposerEditorEl() || editorEl;
      if (edAfter && !hasUnsentComposerEdit && readNormalizedComposerText(edAfter) === normalizeComposerCompareText(message)) {
        clearComposerEditor(edAfter, { guardExpectedTexts: [message] });
      }
    }
    scheduleSessionSyncPoll();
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

  function findNativeNavTrigger(kind) {
    const isCustomizations = kind === 'customizations';
    const isAutomations = kind === 'automations';
    if (!isCustomizations && !isAutomations) return null;

    const testIdRe = isCustomizations ? /(?:customiz|personaliz|plugin)/i : /automation/i;
    const hrefRe = isCustomizations ? /\/(?:customizations?|personalization|plugins?)(?:[/?#]|$)/i : /\/automations?(?:[/?#]|$)/i;
    const labelRe = isCustomizations
      ? /^(?:customizations?|personalization|plugins?|插件|个性化|自定义扩展|自定义)$/i
      : /^(?:automations?|自动化)$/i;

    const isInsideOwnPluginRoot = (el) => {
      let cur = el;
      while (cur) {
        if (cur.id === 'agy-sidebar-enhanced-root' || cur.id === 'agy-sidebar-native-toggle-root') {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const scopes = [];
    const navInSidebar = sidebarRootEl?.querySelector?.('[data-testid="sidebar-navigation-items"]');
    if (navInSidebar) scopes.push(navInSidebar);
    const navInDoc = doc?.querySelector?.('[data-testid="sidebar-navigation-items"]');
    if (navInDoc && !scopes.includes(navInDoc)) scopes.push(navInDoc);
    if (sidebarRootEl && !scopes.includes(sidebarRootEl)) scopes.push(sidebarRootEl);
    if (doc && !scopes.includes(doc)) scopes.push(doc);

    for (const scope of scopes) {
      if (typeof scope?.querySelectorAll !== 'function') continue;
      let candidates = [];
      try {
        candidates = Array.from(scope.querySelectorAll('a, button, [role="link"], [role="button"], [data-testid]') || []);
      } catch {
        candidates = [];
      }
      for (const el of candidates) {
        if (!el || isInsideOwnPluginRoot(el)) continue;
        const tid = String(el.getAttribute?.('data-testid') || '').trim();
        if (tid === 'sidebar-navigation-items') continue;
        if (tid && testIdRe.test(tid)) return el;
        const href = String(el.getAttribute?.('href') || '').trim();
        if (href && hrefRe.test(href)) return el;
        const aria = String(el.getAttribute?.('aria-label') || '').trim();
        const titleAttr = String(el.getAttribute?.('title') || '').trim();
        const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if ((aria && labelRe.test(aria)) || (titleAttr && labelRe.test(titleAttr)) || (txt && labelRe.test(txt))) {
          return el;
        }
      }
    }
    return null;
  }

  function syncNavActiveState() {
    if (customizationsNavBtnEl) {
      customizationsNavBtnEl.setAttribute('data-active', activeNavKey === 'customizations' ? 'true' : 'false');
    }
    if (automationsNavBtnEl) {
      automationsNavBtnEl.setAttribute('data-active', activeNavKey === 'automations' ? 'true' : 'false');
    }
  }

  async function openNavEntry(kind) {
    const cleanKind = kind === 'customizations' || kind === 'automations' ? kind : '';
    if (!cleanKind) return { ok: false, error: 'INVALID_NAV_ENTRY' };

    openMenuKey = null;
    const trigger = findNativeNavTrigger(cleanKind);
    if (trigger && clickNativeRow(trigger)) {
      activeNavKey = cleanKind;
      syncNavActiveState();
      return { ok: true, mode: 'native-click', kind: cleanKind };
    }

    if (cleanKind === 'customizations') {
      if (typeof ctx?.services?.call === 'function') {
        try {
          await ctx.services.call('customizations', 'openCenter', []);
          activeNavKey = cleanKind;
          syncNavActiveState();
          return { ok: true, mode: 'customizations-plugin', kind: cleanKind };
        } catch {}
      }
      if (typeof ctx?.settings?.open === 'function') {
        activeNavKey = cleanKind;
        syncNavActiveState();
        try {
          await ctx.settings.open({ tab: 'plugins' });
          return { ok: true, mode: 'host-settings', kind: cleanKind };
        } catch {}
      }
    }

    toastBanner = {
      tone: 'warn',
      text: t('error.nativeEntryUnavailable', {
        name: cleanKind === 'customizations' ? t('nav.customizations') : t('nav.automations')
      })
    };
    render();
    return { ok: false, error: 'NATIVE_ENTRY_UNAVAILABLE', kind: cleanKind };
  }

  function bindDraftComposerListeners() {
    unbindDraftComposerListeners();
    if (!draftSession || disposed) return;

    const localDisposers = [];
    const boundEditors = new Set();
    const boundSendBtns = new Set();
    let nativeProjectSelectorOpenAt = 0;

    const findMatchedEditorFromEvent = (ev) => {
      const editors = getAllComposerEditorEls();
      if (ev?.target) {
        const hit = editors.find((ed) => ev.target === ed || (typeof ed.contains === 'function' && ed.contains(ev.target)));
        if (hit) return hit;
      }
      return getComposerEditorEl();
    };

    const syncDraftFromNativeProjectSelectorEl = (itemEl) => {
      if (!itemEl || !draftSession || draftSession.status !== 'draft') return false;
      const rawText = String(itemEl.innerText || itemEl.textContent || itemEl.getAttribute?.('aria-label') || itemEl.getAttribute?.('title') || '')
        .replace(/\s+/g, ' ')
        .trim();
      const attrProjectId = String(itemEl.getAttribute?.('data-project-id') || '').trim();
      const attrUri = String(itemEl.getAttribute?.('data-workspace-uri') || itemEl.getAttribute?.('data-uri') || '').trim();
      const attrPath = String(itemEl.getAttribute?.('data-workspace-path') || itemEl.getAttribute?.('data-path') || '').trim();

      if (/^(?:no\s+project|none|unassigned|new\s+workspace|无项目关联|无关联项目|无工作区|新建工作区)$/i.test(rawText)) {
        cancelDraftSession();
        return true;
      }

      const normAttrPath = normalizePathForCompare(attrPath || attrUri);
      const matchedProj = orgState.projects.find((p) => {
        if (attrProjectId && (
          p.id === attrProjectId
          || p.nativeProjectId === attrProjectId
          || (Array.isArray(p.aliases) && p.aliases.includes(attrProjectId))
          || (Array.isArray(p.mergedProjectIds) && p.mergedProjectIds.includes(attrProjectId))
        )) {
          return true;
        }
        if (normAttrPath) {
          const pNorm = normalizePathForCompare(p.rootPath || p.path || p.uri || '');
          if (pNorm && pNorm === normAttrPath) return true;
        }
        if (rawText && p.name && p.name.trim().toLowerCase() === rawText.toLowerCase()) {
          return true;
        }
        return false;
      }) || null;

      if (matchedProj) {
        clearDraftTransientExpansions(draftSession);
        const nextPath = matchedProj.rootPath || matchedProj.path || '';
        const nextUri = matchedProj.uri || (nextPath ? `file://${encodeURI(nextPath).replace(/%2F/g, '/')}` : '');
        const mainWt = Array.isArray(matchedProj.worktrees)
          ? matchedProj.worktrees.find((w) => w.isMain && !w.bare && w.status !== 'missing') || null
          : null;
        draftSession.projectId = matchedProj.id;
        draftSession.nativeProjectId = matchedProj.nativeProjectId || null;
        draftSession.parentNativeProjectId = matchedProj.nativeProjectId || null;
        draftSession.draftPageNativeProjectId = matchedProj.nativeProjectId || null;
        draftSession.nativeEnvironmentId = null;
        draftSession.nativeEnvironmentName = null;
        draftSession.isLinkedWorktree = false;
        draftSession.nativeProjectSynced = true;
        draftSession.nativeWorktreeSynced = true;
        draftSession.projectName = matchedProj.name || '';
        draftSession.worktreeId = mainWt?.worktreeId || null;
        draftSession.worktreePath = mainWt?.path || nextPath;
        draftSession.workspaceUri = mainWt?.uri || nextUri;
        draftSession.branch = mainWt?.branch || matchedProj.branchName || '';
        transientExpandedIds.add(`project:${matchedProj.id}`);
        if (matchedProj.groupId) transientExpandedIds.add(`group:${matchedProj.groupId}`);
        renderDraftTargetBar();
        render();
        return true;
      }

      if (normAttrPath || attrUri) {
        clearDraftTransientExpansions(draftSession);
        draftSession.projectId = null;
        draftSession.nativeProjectId = attrProjectId || null;
        draftSession.parentNativeProjectId = attrProjectId || null;
        draftSession.draftPageNativeProjectId = attrProjectId || null;
        draftSession.nativeEnvironmentId = null;
        draftSession.nativeEnvironmentName = null;
        draftSession.isLinkedWorktree = false;
        draftSession.nativeProjectSynced = true;
        draftSession.nativeWorktreeSynced = true;
        draftSession.projectName = rawText || '';
        draftSession.worktreeId = null;
        draftSession.worktreePath = normAttrPath || '';
        draftSession.workspaceUri = attrUri || (normAttrPath ? `file://${encodeURI(normAttrPath).replace(/%2F/g, '/')}` : '');
        draftSession.branch = '';
        renderDraftTargetBar();
        render();
        return true;
      }

      if (itemEl.matches?.('[data-testid="project-selector-item"]') || itemEl.closest?.('[data-testid="project-selector-item"]')) {
        cancelDraftSession();
        return true;
      }
      return false;
    };

    const handleSendTrigger = (ev) => {
      if (disposed || !draftSession) return;
      if (ev && handledDraftEvents.has(ev)) return;
      const editor = findMatchedEditorFromEvent(ev);
      const text = readNormalizedComposerText(editor);
      if (!text && !hasPendingDraftImages()) return;
      if (ev) handledDraftEvents.add(ev);
      ev?.preventDefault?.();
      ev?.stopPropagation?.();
      ev?.stopImmediatePropagation?.();
      void commitDraftSession(text, { clearEditor: true, editorEl: editor });
    };

    const handleEditorKeyDown = (ev) => {
      if (disposed || !draftSession || !ev) return;
      if (handledDraftEvents.has(ev)) return;
      if (ev.key !== 'Enter' || ev.shiftKey || ev.altKey || ev.isComposing) return;
      const editors = getAllComposerEditorEls();
      if (editors.length === 0) return;
      const matchedEditor = ev.target
        ? editors.find((ed) => ev.target === ed || (typeof ed.contains === 'function' && ed.contains(ev.target)))
        : editors[0];
      if (!matchedEditor) return;
      const text = readNormalizedComposerText(matchedEditor);
      if (!text && !hasPendingDraftImages()) return;
      handledDraftEvents.add(ev);
      ev.preventDefault?.();
      ev.stopPropagation?.();
      ev.stopImmediatePropagation?.();
      void commitDraftSession(text, { clearEditor: true, editorEl: matchedEditor });
    };

    const handleComposerPasteCapture = (ev) => {
      if (disposed || !draftSession || !ev) return;
      const files = [];
      if (ev.clipboardData?.files?.length) {
        files.push(...Array.from(ev.clipboardData.files));
      } else if (ev.clipboardData?.items?.length) {
        for (const item of Array.from(ev.clipboardData.items)) {
          if (item?.kind === 'file' && String(item.type || '').startsWith('image/')) {
            const f = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
            if (f) files.push(f);
          }
        }
      }
      if (files.length > 0) captureFilesToDraftAttachments(files);
    };

    const handleComposerDropCapture = (ev) => {
      if (disposed || !draftSession || !ev) return;
      if (ev.dataTransfer?.files?.length) {
        captureFilesToDraftAttachments(ev.dataTransfer.files);
      }
    };

    const handleComposerFileInputChange = (ev) => {
      if (disposed || !draftSession || !ev?.target) return;
      const el = ev.target;
      if (String(el.tagName || '').toUpperCase() === 'INPUT' && String(el.type || '').toLowerCase() === 'file' && el.files?.length) {
        captureFilesToDraftAttachments(el.files);
      }
    };

    const handleDocClickCapture = (ev) => {
      if (disposed || !draftSession || !ev) return;
      if (programmaticDraftSyncDepth > 0) return;
      const targetEl = ev.target;
      if (targetEl && !isInsideOwnSidebarUi(targetEl)) {
        const triggerEl = typeof targetEl.closest === 'function'
          ? targetEl.closest('[data-testid="project-selector-trigger"]')
          : (targetEl.getAttribute?.('data-testid') === 'project-selector-trigger' ? targetEl : null);
        if (triggerEl) {
          nativeProjectSelectorOpenAt = Date.now();
        } else {
          const branchOptEl = typeof targetEl.closest === 'function'
            ? targetEl.closest('[data-testid="branch-option"]')
            : (targetEl.getAttribute?.('data-testid') === 'branch-option' ? targetEl : null);
          if (branchOptEl && !branchOptEl.disabled && branchOptEl.getAttribute?.('aria-disabled') !== 'true') {
            const nextBranch = String(branchOptEl.querySelector?.('[title]')?.getAttribute?.('title') || branchOptEl.textContent || '')
              .replace(/\s+/g, ' ')
              .trim();
            if (nextBranch && draftSession.status === 'draft') {
              draftSession.branch = nextBranch;
              renderDraftTargetBar();
              render();
            }
            return;
          }
          const itemEl = typeof targetEl.closest === 'function'
            ? (targetEl.closest('[data-testid="project-selector-item"]')
              || targetEl.closest('[data-testid="project-selector-no-project"]')
              || ((Date.now() - nativeProjectSelectorOpenAt) < 15000 ? targetEl.closest('[role="menuitem"], [role="option"], [role="menuitemradio"]') : null))
            : (targetEl.getAttribute?.('data-testid') === 'project-selector-item' || targetEl.getAttribute?.('data-testid') === 'project-selector-no-project' ? targetEl : null);
          if (itemEl) {
            if (itemEl.getAttribute?.('data-testid') === 'project-selector-no-project') {
              cancelDraftSession();
            } else {
              syncDraftFromNativeProjectSelectorEl(itemEl);
            }
            nativeProjectSelectorOpenAt = 0;
            return;
          }
        }
      }
      const sendBtns = getAllComposerSendButtonEls();
      const matchedSendBtn = sendBtns.find((btn) => targetEl === btn || (typeof btn.contains === 'function' && btn.contains(targetEl)));
      if (matchedSendBtn) {
        handleSendTrigger(ev);
      }
    };

    const syncDirectBindings = () => {
      const nextEditors = getAllComposerEditorEls();
      for (const ed of Array.from(boundEditors)) {
        if (!nextEditors.includes(ed)) {
          if (ed?.removeEventListener) {
            ed.removeEventListener('keydown', handleEditorKeyDown, true);
            ed.removeEventListener('paste', handleComposerPasteCapture, true);
            ed.removeEventListener('drop', handleComposerDropCapture, true);
          }
          boundEditors.delete(ed);
        }
      }
      for (const ed of nextEditors) {
        if (!boundEditors.has(ed)) {
          if (ed?.addEventListener) {
            ed.addEventListener('keydown', handleEditorKeyDown, true);
            ed.addEventListener('paste', handleComposerPasteCapture, true);
            ed.addEventListener('drop', handleComposerDropCapture, true);
          }
          boundEditors.add(ed);
        }
      }

      const nextSendBtns = getAllComposerSendButtonEls();
      for (const btn of Array.from(boundSendBtns)) {
        if (!nextSendBtns.includes(btn)) {
          if (btn?.removeEventListener) {
            btn.removeEventListener('click', handleSendTrigger, true);
          }
          boundSendBtns.delete(btn);
        }
      }
      for (const btn of nextSendBtns) {
        if (!boundSendBtns.has(btn)) {
          if (btn?.addEventListener) {
            btn.addEventListener('click', handleSendTrigger, true);
          }
          boundSendBtns.add(btn);
        }
      }
    };

    syncDirectBindings();

    if (doc?.addEventListener) {
      doc.addEventListener('keydown', handleEditorKeyDown, true);
      doc.addEventListener('click', handleDocClickCapture, true);
      doc.addEventListener('paste', handleComposerPasteCapture, true);
      doc.addEventListener('drop', handleComposerDropCapture, true);
      doc.addEventListener('change', handleComposerFileInputChange, true);
      localDisposers.push(() => {
        doc.removeEventListener?.('keydown', handleEditorKeyDown, true);
        doc.removeEventListener?.('click', handleDocClickCapture, true);
        doc.removeEventListener?.('paste', handleComposerPasteCapture, true);
        doc.removeEventListener?.('drop', handleComposerDropCapture, true);
        doc.removeEventListener?.('change', handleComposerFileInputChange, true);
      });
    }
    if (ctx?.anchors?.observe) {
      localDisposers.push(ctx.anchors.observe('composer.root', () => {
        syncDirectBindings();
        if (draftSession) renderDraftTargetBar();
      }));
      localDisposers.push(ctx.anchors.observe('composer.editor', () => syncDirectBindings()));
      localDisposers.push(ctx.anchors.observe('composer.sendButton', () => syncDirectBindings()));
    }

    draftComposerCleanup = () => {
      for (const ed of boundEditors) {
        if (ed?.removeEventListener) {
          ed.removeEventListener('keydown', handleEditorKeyDown, true);
          ed.removeEventListener('paste', handleComposerPasteCapture, true);
          ed.removeEventListener('drop', handleComposerDropCapture, true);
        }
      }
      boundEditors.clear();
      for (const btn of boundSendBtns) {
        if (btn?.removeEventListener) {
          btn.removeEventListener('click', handleSendTrigger, true);
        }
      }
      boundSendBtns.clear();
      for (const fn of localDisposers.splice(0).reverse()) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
    };
  }

  function isInsideOwnSidebarUi(el) {
    let cur = el;
    while (cur) {
      if (
        cur.id === 'agy-sidebar-enhanced-root'
        || cur.id === 'agy-sidebar-native-toggle-root'
        || cur.id === 'agy-sidebar-modal-root'
        || cur.id === 'agy-sidebar-menu-root'
        || cur.id === 'agy-sidebar-draft-target-root'
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function findNativeNewConversationTrigger() {
    const testIdRe = /^(?:sidebar[-_])?(?:new|create|start)[-_]?(?:conversation|chat|session)(?:[-_]?(?:button|btn|trigger))?$/i;
    const labelRe = /^(?:\+\s*)?(?:start\s+(?:a\s+)?)?(?:create\s+)?(?:new\s+(?:conversation|chat|session)(?:\s+button)?|新建会话(?:按钮)?|新建对话(?:按钮)?|新对话|开始新会话|开始新对话)$/i;
    const scopedLabelRe = /^(?:new\s+(?:conversation|chat)\s+in\s+(?:project|workspace)|在(?:项目|工作区)中新建(?:会话|对话))$/i;
    const stripShortcutSuffix = (s) => String(s || '')
      .replace(/\s*(?:\([^)]*(?:⌘|⇧|⌥|⌃|ctrl|cmd|alt|shift)[^)]*\)|(?:⌘|⇧|⌥|⌃|ctrl\+|cmd\+)[^\s]*)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    const directSelectors = [
      '[data-testid="new-conversation-button"]',
      '[data-testid="new-chat-button"]',
      '[data-testid="new-conversation"]',
      '[data-testid="create-conversation-button"]',
      '[data-testid="start-conversation-button"]'
    ];
    for (const sel of directSelectors) {
      const el = sidebarRootEl?.querySelector?.(sel) || doc?.querySelector?.(sel);
      if (el && !isInsideOwnSidebarUi(el)) return el;
    }

    const scopes = [];
    if (sidebarRootEl) scopes.push(sidebarRootEl);
    if (doc && !scopes.includes(doc)) scopes.push(doc);

    let fallbackScopedEl = null;
    let fallbackHrefEl = null;
    for (const scope of scopes) {
      if (typeof scope?.querySelectorAll !== 'function') continue;
      let candidates = [];
      try {
        candidates = Array.from(scope.querySelectorAll('button, a, [role="button"], [role="link"], [data-testid]') || []);
      } catch {
        candidates = [];
      }
      for (const el of candidates) {
        if (!el || isInsideOwnSidebarUi(el)) continue;
        if (typeof el.closest === 'function' && el.closest('[data-testid="conversation-row-sidebar"]')) continue;
        const tid = String(el.getAttribute?.('data-testid') || '').trim();
        if (tid && testIdRe.test(tid)) return el;
        const aria = stripShortcutSuffix(el.getAttribute?.('aria-label') || '');
        const titleAttr = stripShortcutSuffix(el.getAttribute?.('title') || '');
        const txt = stripShortcutSuffix(el.textContent || '');
        if ((aria && labelRe.test(aria)) || (titleAttr && labelRe.test(titleAttr)) || (txt && labelRe.test(txt))) {
          return el;
        }
        if (!fallbackScopedEl && ((aria && scopedLabelRe.test(aria)) || (titleAttr && scopedLabelRe.test(titleAttr)) || (txt && scopedLabelRe.test(txt)))) {
          fallbackScopedEl = el;
        }
        const href = String(el.getAttribute?.('href') || '').trim();
        if (!fallbackHrefEl && (href === '/' || href === '/new' || href === '/c/new')) {
          fallbackHrefEl = el;
        }
      }
    }
    return fallbackScopedEl || fallbackHrefEl;
  }

  function isOnConversationRoute() {
    if (ctx?.hostDom?.getSessionId?.()) return true;
    const pathname = String(win?.location?.pathname || '').trim();
    return /^\/c\/[^/]+/i.test(pathname);
  }

  function findNativeProjectNewConversationTrigger(nativeProjectId) {
    const pid = String(nativeProjectId || '').trim();
    if (!pid) return null;
    const scopes = [];
    if (sidebarRootEl) scopes.push(sidebarRootEl);
    if (doc && !scopes.includes(doc)) scopes.push(doc);
    for (const scope of scopes) {
      if (typeof scope?.querySelectorAll !== 'function') continue;
      let links = [];
      try {
        links = Array.from(scope.querySelectorAll('[data-testid="project-header-actions"] a[href], a[href*="project="]') || []);
      } catch {
        links = [];
      }
      for (const link of links) {
        if (!link || isInsideOwnSidebarUi(link)) continue;
        const href = String(link.getAttribute?.('href') || '').trim();
        if (!href) continue;
        try {
          const parsed = new URL(href, 'http://localhost');
          if (parsed.pathname === '/' && parsed.searchParams.get('project') === pid) {
            return link;
          }
        } catch {}
      }
    }
    return null;
  }

  function navigateNewConversationViaSpa(nativeProjectId = null) {
    const pid = String(nativeProjectId || '').trim();
    const targetPath = pid ? `/?project=${encodeURIComponent(pid)}` : '/';
    if (typeof ctx?.hostDom?.navigatePath === 'function') {
      try {
        void Promise.resolve(ctx.hostDom.navigatePath(targetPath)).catch(() => {});
        return true;
      } catch {}
    }
    if (typeof win?.history?.pushState === 'function') {
      try {
        win.history.pushState(null, '', targetPath);
        if (typeof win?.dispatchEvent === 'function') {
          const ev = typeof win.PopStateEvent === 'function'
            ? new win.PopStateEvent('popstate')
            : (typeof globalThis.PopStateEvent === 'function'
              ? new globalThis.PopStateEvent('popstate')
              : (typeof globalThis.Event === 'function' ? new globalThis.Event('popstate') : /** @type {any} */ ({ type: 'popstate' })));
          win.dispatchEvent(ev);
        }
        return true;
      } catch {}
    }
    return false;
  }

  function navigateToNewConversationView(draft = null) {
    const wasOnConversation = isOnConversationRoute();
    const targetNativeProjectId = String(draft?.draftPageNativeProjectId || '').trim();

    if (targetNativeProjectId) {
      const nativeProjNewBtn = findNativeProjectNewConversationTrigger(targetNativeProjectId);
      let navigated = false;
      if (nativeProjNewBtn) {
        try {
          navigated = clickNativeRow(nativeProjNewBtn);
        } catch {}
      }
      if (!navigated) {
        navigated = navigateNewConversationViaSpa(targetNativeProjectId);
      }
      if ((!navigated || isOnConversationRoute()) && wasOnConversation) {
        const nativeNewBtn = findNativeNewConversationTrigger();
        if (nativeNewBtn) {
          try { clickNativeRow(nativeNewBtn); } catch {}
        }
        if (isOnConversationRoute()) {
          navigateNewConversationViaSpa(targetNativeProjectId);
        }
      }
      lastDomSessionId = null;
      return;
    }

    const nativeNewBtn = findNativeNewConversationTrigger();
    let clickedNative = false;
    if (nativeNewBtn) {
      try {
        clickedNative = clickNativeRow(nativeNewBtn);
      } catch {}
    }
    // Always leave previous conversation route (/c/<id>) if native button was missing or did not navigate away
    if ((!clickedNative || isOnConversationRoute()) && wasOnConversation) {
      navigateNewConversationViaSpa();
    }
    lastDomSessionId = null;
  }

  function runProgrammaticDraftAction(fn) {
    programmaticDraftSyncDepth += 1;
    try {
      return fn();
    } finally {
      programmaticDraftSyncDepth = Math.max(0, programmaticDraftSyncDepth - 1);
    }
  }

  function waitDraftSyncTick(ms, syncToken, draftId) {
    return new Promise((resolve) => {
      const tid = setTimeout(() => {
        draftSyncTimers.delete(tid);
        const stillValid = !disposed
          && syncToken === draftSyncSeq
          && Boolean(draftSession && draftSession.draftId === draftId && draftSession.status === 'draft');
        resolve(stillValid);
      }, ms);
      draftSyncTimers.add(tid);
    });
  }

  function dispatchEscapeToCloseNativeMenu() {
    if (!doc || typeof doc.dispatchEvent !== 'function') return;
    try {
      const KeyEv = win?.KeyboardEvent || globalThis.KeyboardEvent;
      if (typeof KeyEv === 'function') {
        doc.dispatchEvent(new KeyEv('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      }
    } catch {}
  }

  function normalizeDraftUiLabel(raw) {
    return String(raw || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function readBranchPillState(branchTrig) {
    if (!branchTrig) return { branch: '', envSuffix: '', isReadonly: false };
    const isReadonly = branchTrig.getAttribute?.('data-branch-readonly') === 'true';
    const labelEl = branchTrig.querySelector?.('[data-testid="branch-pill-label"]');
    const branch = String(labelEl?.textContent || '').replace(/\s+/g, ' ').trim();
    const fullText = String(branchTrig.textContent || '').replace(/\s+/g, ' ').trim();
    let envSuffix = '';
    if (branch && fullText.length > branch.length) {
      const rest = fullText.slice(branch.length).trim();
      const dotIdx = rest.indexOf('·');
      if (dotIdx >= 0) {
        envSuffix = rest.slice(dotIdx + 1).trim();
      }
    } else if (!branch && fullText.includes('·')) {
      const parts = fullText.split('·');
      envSuffix = parts.slice(1).join('·').trim();
    }
    return {
      branch: branch || fullText.split('·')[0].trim(),
      envSuffix,
      isReadonly
    };
  }

  async function syncNativeDraftControls(draft) {
    if (!draft || disposed) return;
    const targetDraftId = draft.draftId;
    const syncToken = ++draftSyncSeq;
    const isStillActive = () => !disposed
      && syncToken === draftSyncSeq
      && Boolean(draftSession && draftSession.draftId === targetDraftId && draftSession.status === 'draft');

    if (typeof doc?.querySelector !== 'function') return;

    const queryVisible = (sel) => {
      try {
        const el = doc.querySelector(sel);
        return el && !isInsideOwnSidebarUi(el) ? el : null;
      } catch {
        return null;
      }
    };

    const queryAllExternal = (sel) => {
      if (typeof doc.querySelectorAll !== 'function') return [];
      try {
        return Array.from(doc.querySelectorAll(sel) || []).filter((el) => el && !isInsideOwnSidebarUi(el));
      } catch {
        return [];
      }
    };

    const candidateProjectNames = Array.from(new Set(
      [
        draft.projectName,
        draft.nativeProjectName,
        basenameOfLocalPath(draft.worktreePath)
      ]
        .map((v) => normalizeDraftUiLabel(v))
        .filter(Boolean)
    ));

    // Wait briefly for draft page native selectors to mount after route transition
    let projTrig = queryVisible('[data-testid="project-selector-trigger"]');
    let branchTrig = queryVisible('[data-testid="branch-pill-trigger"]');
    let envTrig = queryVisible('[data-testid="environment-selector-trigger"]');
    if (!projTrig && !branchTrig && !envTrig) {
      for (let i = 0; i < 6; i += 1) {
        if (!(await waitDraftSyncTick(50, syncToken, targetDraftId))) return;
        projTrig = queryVisible('[data-testid="project-selector-trigger"]');
        branchTrig = queryVisible('[data-testid="branch-pill-trigger"]');
        envTrig = queryVisible('[data-testid="environment-selector-trigger"]');
        if (projTrig || branchTrig || envTrig) break;
      }
    }
    if (!isStillActive()) return;

    // 1. Sync Project Selector if URL ?project=... did not apply or nativeProjectId was absent
    if (projTrig && candidateProjectNames.length > 0) {
      const checkProjectMatched = (trig) => {
        if (!trig) return false;
        const selType = String(trig.getAttribute?.('data-project-selection') || '').trim();
        if (selType === 'standalone' || selType === 'none' || selType === 'magicWorkspace') return false;
        const trigText = normalizeDraftUiLabel(trig.textContent);
        if (trigText && candidateProjectNames.includes(trigText)) return true;
        if (draft.draftPageNativeProjectId && selType === 'project') {
          try {
            const curSearch = String(win?.location?.search || '');
            if (curSearch && new URLSearchParams(curSearch).get('project') === draft.draftPageNativeProjectId) {
              return true;
            }
          } catch {}
        }
        return false;
      };

      // Give URL navigation a moment to settle before opening the project dropdown
      if (draft.draftPageNativeProjectId && !checkProjectMatched(projTrig)) {
        for (let i = 0; i < 4; i += 1) {
          if (!(await waitDraftSyncTick(55, syncToken, targetDraftId))) return;
          projTrig = queryVisible('[data-testid="project-selector-trigger"]');
          if (checkProjectMatched(projTrig)) break;
        }
      }
      if (!isStillActive()) return;

      if (projTrig && !checkProjectMatched(projTrig)) {
        runProgrammaticDraftAction(() => {
          try { projTrig.click?.(); } catch {}
        });
        let items = queryAllExternal('[data-testid="project-selector-item"]');
        for (let i = 0; i < 4 && items.length === 0; i += 1) {
          if (!(await waitDraftSyncTick(45, syncToken, targetDraftId))) return;
          items = queryAllExternal('[data-testid="project-selector-item"]');
        }
        if (!isStillActive()) return;

        const matchedItem = items.find((el) => {
          const nameAttr = normalizeDraftUiLabel(el.getAttribute?.('data-project-name'));
          if (nameAttr && candidateProjectNames.includes(nameAttr)) return true;
          const txt = normalizeDraftUiLabel(el.textContent);
          return Boolean(txt && candidateProjectNames.includes(txt));
        }) || null;

        if (matchedItem) {
          runProgrammaticDraftAction(() => {
            try { matchedItem.click?.(); } catch {}
          });
          draft.nativeProjectSynced = true;
          if (!(await waitDraftSyncTick(70, syncToken, targetDraftId))) return;
        } else if (items.length > 0 || queryVisible('[data-testid="project-selector-list"]')) {
          runProgrammaticDraftAction(() => dispatchEscapeToCloseNativeMenu());
        }
      } else if (checkProjectMatched(projTrig)) {
        draft.nativeProjectSynced = true;
      }
    }

    if (!isStillActive()) return;

    // 2. Wait briefly for branch-pill-trigger or environment-selector-trigger to appear
    branchTrig = queryVisible('[data-testid="branch-pill-trigger"]');
    envTrig = queryVisible('[data-testid="environment-selector-trigger"]');
    if (!branchTrig && !envTrig && projTrig) {
      for (let i = 0; i < 8; i += 1) {
        if (!(await waitDraftSyncTick(60, syncToken, targetDraftId))) return;
        branchTrig = queryVisible('[data-testid="branch-pill-trigger"]');
        envTrig = queryVisible('[data-testid="environment-selector-trigger"]');
        if (branchTrig || envTrig) break;
      }
    }
    if (!isStillActive()) return;

    // 3. Sync Worktree / Environment selector
    const wantNativeEnvName = normalizeDraftUiLabel(draft.nativeEnvironmentName);
    const wantLocalSot = !draft.isLinkedWorktree || Boolean(draft.nativeProjectId);

    if (wantNativeEnvName) {
      if (branchTrig) {
        const curState = readBranchPillState(branchTrig);
        if (curState.isReadonly && normalizeDraftUiLabel(curState.envSuffix) === wantNativeEnvName) {
          draft.nativeWorktreeSynced = true;
        } else {
          runProgrammaticDraftAction(() => {
            try { branchTrig.click?.(); } catch {}
          });
          let menuItems = [];
          for (let i = 0; i < 5; i += 1) {
            menuItems = queryAllExternal('[role="menuitem"]').filter(
              (el) => el.getAttribute?.('data-testid') !== 'branch-option'
            );
            if (menuItems.length > 0) break;
            if (!(await waitDraftSyncTick(45, syncToken, targetDraftId))) return;
          }
          if (!isStillActive()) return;
          const hitEnv = menuItems.find((el) => normalizeDraftUiLabel(el.textContent) === wantNativeEnvName)
            || menuItems.find((el) => normalizeDraftUiLabel(el.textContent).includes(wantNativeEnvName))
            || null;
          if (hitEnv) {
            runProgrammaticDraftAction(() => {
              try { hitEnv.click?.(); } catch {}
            });
            draft.nativeWorktreeSynced = true;
            if (!(await waitDraftSyncTick(60, syncToken, targetDraftId))) return;
          } else {
            runProgrammaticDraftAction(() => dispatchEscapeToCloseNativeMenu());
          }
        }
      } else if (envTrig) {
        if (normalizeDraftUiLabel(envTrig.textContent) === wantNativeEnvName) {
          draft.nativeWorktreeSynced = true;
        } else {
          runProgrammaticDraftAction(() => {
            try { envTrig.click?.(); } catch {}
          });
          let envMenu = queryVisible('[data-testid="environment-selector-menu"]');
          for (let i = 0; i < 5 && !envMenu; i += 1) {
            if (!(await waitDraftSyncTick(45, syncToken, targetDraftId))) return;
            envMenu = queryVisible('[data-testid="environment-selector-menu"]');
          }
          if (!isStillActive()) return;
          if (envMenu && typeof envMenu.querySelectorAll === 'function') {
            const items = Array.from(envMenu.querySelectorAll('[role="menuitem"], [role="option"], button') || []);
            const hitEnv = items.find((el) => normalizeDraftUiLabel(el.textContent) === wantNativeEnvName)
              || items.find((el) => normalizeDraftUiLabel(el.textContent).includes(wantNativeEnvName))
              || null;
            if (hitEnv) {
              runProgrammaticDraftAction(() => {
                try { hitEnv.click?.(); } catch {}
              });
              draft.nativeWorktreeSynced = true;
              if (!(await waitDraftSyncTick(60, syncToken, targetDraftId))) return;
            } else {
              runProgrammaticDraftAction(() => dispatchEscapeToCloseNativeMenu());
            }
          }
        }
      }
    } else if (wantLocalSot) {
      if (branchTrig) {
        const curState = readBranchPillState(branchTrig);
        if (!curState.isReadonly && !curState.envSuffix) {
          draft.nativeWorktreeSynced = true;
        } else {
          runProgrammaticDraftAction(() => {
            try { branchTrig.click?.(); } catch {}
          });
          let checkedCopy = null;
          let selectedEnvItem = null;
          for (let i = 0; i < 5; i += 1) {
            checkedCopy = queryAllExternal('[role="menuitemcheckbox"][aria-checked="true"]')[0] || null;
            const envItems = queryAllExternal('[role="menuitem"]').filter(
              (el) => el.getAttribute?.('data-testid') !== 'branch-option'
            );
            selectedEnvItem = envItems.find((el) => (
              el.getAttribute?.('aria-selected') === 'true'
              || el.getAttribute?.('aria-current') === 'true'
              || el.hasAttribute?.('data-selected')
              || (curState.envSuffix && normalizeDraftUiLabel(el.textContent) === normalizeDraftUiLabel(curState.envSuffix))
            )) || null;
            if (checkedCopy || selectedEnvItem) break;
            if (!(await waitDraftSyncTick(45, syncToken, targetDraftId))) return;
          }
          if (!isStillActive()) return;
          const toggleTarget = checkedCopy || selectedEnvItem;
          if (toggleTarget) {
            runProgrammaticDraftAction(() => {
              try { toggleTarget.click?.(); } catch {}
            });
            draft.nativeWorktreeSynced = true;
            if (!(await waitDraftSyncTick(60, syncToken, targetDraftId))) return;
          }
          if (queryVisible('[data-testid="branch-option"], [role="menuitemcheckbox"]')) {
            runProgrammaticDraftAction(() => dispatchEscapeToCloseNativeMenu());
          }
        }
      } else if (envTrig) {
        const hasWorktreeIcon = Boolean(
          envTrig.querySelector?.('[data-icon="call_split"], [name="call_split"]')
          || /worktree|工作树|copy/i.test(String(envTrig.textContent || ''))
        );
        if (!hasWorktreeIcon) {
          draft.nativeWorktreeSynced = true;
        } else {
          runProgrammaticDraftAction(() => {
            try { envTrig.click?.(); } catch {}
          });
          let envMenu = queryVisible('[data-testid="environment-selector-menu"]');
          for (let i = 0; i < 5 && !envMenu; i += 1) {
            if (!(await waitDraftSyncTick(45, syncToken, targetDraftId))) return;
            envMenu = queryVisible('[data-testid="environment-selector-menu"]');
          }
          if (!isStillActive()) return;
          if (envMenu && typeof envMenu.querySelector === 'function') {
            const sotBtn = envMenu.querySelector('[role="menuitem"], button');
            if (sotBtn) {
              runProgrammaticDraftAction(() => {
                try { sotBtn.click?.(); } catch {}
              });
              draft.nativeWorktreeSynced = true;
              if (!(await waitDraftSyncTick(60, syncToken, targetDraftId))) return;
            } else {
              runProgrammaticDraftAction(() => dispatchEscapeToCloseNativeMenu());
            }
          }
        }
      }
    }

    if (!isStillActive()) return;

    // 4. Verify branch pill matches target branch (read-only check; never trigger destructive git checkout)
    branchTrig = queryVisible('[data-testid="branch-pill-trigger"]');
    if (branchTrig) {
      const finalState = readBranchPillState(branchTrig);
      if (finalState.branch) {
        if (draft.branch) {
          draft.nativeBranchSynced = normalizeDraftUiLabel(finalState.branch) === normalizeDraftUiLabel(draft.branch);
        } else if (wantLocalSot || draft.nativeWorktreeSynced) {
          draft.branch = finalState.branch;
          draft.nativeBranchSynced = true;
        }
      }
    }

    renderDraftTargetBar();
    render();
  }

  function startDraftSession({
    projectId = null,
    groupId = null,
    groupName = '',
    targetScope = null,
    nativeProjectId = null,
    parentNativeProjectId = null,
    nativeEnvironmentId = null,
    nativeEnvironmentName = null,
    projectName = '',
    worktreeId = null,
    worktreePath = '',
    workspaceUri = '',
    branch = '',
    isMainWorktree = null,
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

    clearComposerGuardTimers();
    clearDraftSyncTimers();

    const cleanWsPath = String(worktreePath || '').trim()
      || (workspaceUri ? normalizePathForCompare(workspaceUri) : '');
    const cleanWsUri = String(workspaceUri || '').trim()
      || (cleanWsPath ? `file://${encodeURI(cleanWsPath).replace(/%2F/g, '/')}` : '');
    const matchedProj = projectId ? orgState.projects.find((p) => p.id === projectId) : null;
    const matchedWt = (matchedProj && Array.isArray(matchedProj.worktrees) && (worktreeId || cleanWsPath))
      ? matchedProj.worktrees.find((w) => (worktreeId && w.worktreeId === worktreeId) || (cleanWsPath && normalizePathForCompare(w.path) === normalizePathForCompare(cleanWsPath)))
      : null;
    const isLinkedWorktreeTarget = isMainWorktree === true
      ? false
      : Boolean(
        (matchedWt && !matchedWt.isMain)
        || (cleanWsPath && matchedProj?.rootPath && !isSameWorkspacePath(cleanWsPath, matchedProj.rootPath))
      );

    const resolvedParentNativeProjectId = parentNativeProjectId
      || matchedWt?.nativeParentProjectId
      || matchedProj?.nativeProjectId
      || null;
    const explicitNonMainNativeId = nativeProjectId && nativeProjectId !== matchedProj?.nativeProjectId
      ? nativeProjectId
      : null;
    const resolvedNativeProjectId = isLinkedWorktreeTarget
      ? (explicitNonMainNativeId || matchedWt?.nativeProjectId || null)
      : (nativeProjectId || matchedProj?.nativeProjectId || null);
    const resolvedNativeEnvId = nativeEnvironmentId || matchedWt?.nativeEnvironmentId || null;
    const resolvedNativeEnvName = nativeEnvironmentName || matchedWt?.nativeEnvironmentName || null;
    const draftPageNativeProjectId = resolvedNativeProjectId || resolvedParentNativeProjectId || null;
    const resolvedBranch = String(branch || matchedWt?.branch || (!isLinkedWorktreeTarget ? matchedProj?.branchName : '') || '').trim();

    // Preserve ONLY genuine unsent composer drafts when creating a new conversation;
    // never carry over previously submitted message content or stale session history.
    const editorBefore = getComposerEditorEl();
    const beforeText = readNormalizedComposerText(editorBefore);
    const recentSentUserMessages = getRecentSentUserMessageTexts();
    const isStaleSubmitted = isComposerTextStaleSubmitted(beforeText, recentSentUserMessages);
    const preservedUnsentDraft = (beforeText && !isStaleSubmitted) ? beforeText : '';

    draftAttachments = [];
    draftPendingReads = [];
    draftSession = {
      draftId: `draft_${++draftSeq}`,
      status: 'draft',
      projectId: projectId || null,
      groupId: groupId || null,
      groupName: groupName || '',
      targetScope: targetScope || null,
      nativeProjectId: resolvedNativeProjectId,
      parentNativeProjectId: resolvedParentNativeProjectId,
      draftPageNativeProjectId,
      nativeEnvironmentId: resolvedNativeEnvId,
      nativeEnvironmentName: resolvedNativeEnvName,
      nativeProjectName: matchedProj?.nativeProjectName || '',
      isLinkedWorktree: isLinkedWorktreeTarget,
      nativeProjectSynced: false,
      nativeWorktreeSynced: false,
      nativeBranchSynced: false,
      projectName: projectName || matchedProj?.name || groupName || '',
      worktreeId: worktreeId || matchedWt?.worktreeId || null,
      worktreePath: cleanWsPath,
      workspaceUri: cleanWsUri,
      branch: resolvedBranch,
      createdAt: Date.now()
    };
    const currentDraftId = draftSession.draftId;

    activeSessionId = null;
    openMenuKey = null;
    openSubmenuKey = null;
    inlineDialog = null;
    guidanceBanner = null;

    if (groupId) {
      manualCollapseOverrides.delete(`group:${groupId}`);
      transientExpandedIds.add(`group:${groupId}`);
    }
    if (projectId) {
      manualCollapseOverrides.delete(`project:${projectId}`);
      transientExpandedIds.add(`project:${projectId}`);
      const proj = orgState.projects.find((p) => p.id === projectId);
      if (proj?.groupId) {
        manualCollapseOverrides.delete(`group:${proj.groupId}`);
        transientExpandedIds.add(`group:${proj.groupId}`);
      }
    }
    if (draftSession.worktreeId) {
      manualCollapseOverrides.delete(`worktree:${draftSession.worktreeId}`);
      transientExpandedIds.add(`worktree:${draftSession.worktreeId}`);
    }

    if (!preservedUnsentDraft) {
      if (beforeText && editorBefore) {
        clearComposerEditor(editorBefore, {
          guardExpectedTexts: [beforeText, ...recentSentUserMessages],
          draftId: currentDraftId
        });
      }
      clearComposerAttachments();
    }

    // Always leave any previously open conversation view and navigate with target project param
    navigateToNewConversationView(draftSession);

    const editor = getComposerEditorEl() || editorBefore;
    const afterText = readNormalizedComposerText(editor);
    if (preservedUnsentDraft) {
      if (!afterText && editor) {
        setComposerEditorText(editor, preservedUnsentDraft);
      }
      hasUnsentComposerEdit = true;
      // Guard against async native route/button render wiping the preserved unsent draft
      if (typeof doc?.execCommand === 'function') {
        const restoreSeq = composerClearGuardSeq;
        const tid = setTimeout(() => {
          composerGuardTimers.delete(tid);
          if (disposed || restoreSeq !== composerClearGuardSeq) return;
          if (!draftSession || draftSession.draftId !== currentDraftId) return;
          const edNow = getComposerEditorEl() || editor;
          if (edNow && !readNormalizedComposerText(edNow)) {
            setComposerEditorText(edNow, preservedUnsentDraft);
            hasUnsentComposerEdit = true;
          }
        }, 35);
        composerGuardTimers.add(tid);
      }
    } else {
      hasUnsentComposerEdit = false;
      if (editor && afterText) {
        clearComposerEditor(editor, {
          guardExpectedTexts: [beforeText, afterText, ...recentSentUserMessages],
          draftId: currentDraftId
        });
      } else {
        scheduleComposerClearGuard({
          expectedTexts: [beforeText, lastSubmittedComposerText, ...recentSentUserMessages],
          draftId: currentDraftId
        });
      }
    }
    try { editor?.focus?.(); } catch {}

    activeNavKey = null;
    syncNavActiveState();
    bindDraftComposerListeners();
    renderDraftTargetBar();
    render();
    void syncNativeDraftControls(draftSession);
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
              : (typeof globalThis.Event === 'function' ? new globalThis.Event('popstate') : /** @type {any} */ ({ type: 'popstate' })));
          win.dispatchEvent(ev);
        }
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  function syncAnimationPauseState() {
    if (!shadowRoot) return;
    const paused = isWindowBlurred ? 'true' : 'false';
    const els = shadowRoot.querySelectorAll?.('.agy-sb-running-ring, .agy-sb-ring-needs-approval, .agy-sb-sq-ring[data-sq-state="running"]') || [];
    for (const el of els) {
      el.setAttribute('data-paused', paused);
    }
  }

  if (win && typeof win.addEventListener === 'function') {
    const onBlur = () => { isWindowBlurred = true; syncAnimationPauseState(); };
    const onFocus = () => {
      isWindowBlurred = Boolean(doc?.hidden);
      syncAnimationPauseState();
      if (syncSideQuestionState()) render();
      const nowMs = Date.now();
      if (!disposed && !isWindowBlurred && (nowMs - lastFocusWtSyncAt) >= 2000) {
        lastFocusWtSyncAt = nowMs;
        void refreshBootstrap({ skipWorktrees: true, followUp: true });
      }
    };
    const onResize = () => {
      if (openMenuKey) dismissOpenMenusInDom();
    };
    win.addEventListener('blur', onBlur);
    win.addEventListener('focus', onFocus);
    win.addEventListener('resize', onResize);
    disposers.push(() => {
      win.removeEventListener('blur', onBlur);
      win.removeEventListener('focus', onFocus);
      win.removeEventListener('resize', onResize);
    });
  }
  if (doc && typeof doc.addEventListener === 'function') {
    const onVis = () => {
      isWindowBlurred = Boolean(doc.hidden);
      syncAnimationPauseState();
      if (!isWindowBlurred && syncSideQuestionState()) render();
    };
    const isEventInsideActiveMenu = (e) => {
      const path = typeof e?.composedPath === 'function' ? e.composedPath() : [];
      if (path.length > 0) {
        return path.some((node) => node === menuHostEl || node === menuShadowRoot || node === activeMenuAnchorEl);
      }
      const target = e?.target;
      if (!target) return false;
      if (target === menuHostEl || target === activeMenuAnchorEl) return true;
      if (menuHostEl?.contains?.(target) || activeMenuAnchorEl?.contains?.(target)) return true;
      return false;
    };
    const onGlobalMenuPointerMove = (e) => {
      if (!openMenuKey || !e) return;
      const cx = Number(e.clientX);
      const cy = Number(e.clientY);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
      const pt = { x: cx, y: cy };
      lastMenuPointerPos = pt;
      if (!openSubmenuKey) return;
      const openEntry = activeMenuSubmenus.get(openSubmenuKey);
      if (!openEntry) return;

      if (openEntry.stableRect && isPointInRect(pt, openEntry.stableRect, 1)) {
        clearSubmenuTimers();
        if (submenuAimState && submenuAimState.submenuKey === openSubmenuKey) {
          submenuAimState.enteredSubmenu = true;
          submenuAimState.locked = false;
          syncSafeTriangleAttrs();
        }
        return;
      }

      const trigRect = readElementRect(openEntry.triggerEl);
      if (trigRect && isPointInRect(pt, trigRect, 0)) {
        clearSubmenuTimers();
        if (openEntry.stableRect) {
          rebuildSafeTriangleForEntry(openSubmenuKey, openEntry, {
            anchorPoint: pt,
            locked: false,
            enteredSubmenu: false
          });
        }
        return;
      }

      lockActiveSafeTriangle();

      if (!activeMenuStableRect || !isPointInRect(pt, activeMenuStableRect, 0)) {
        if (submenuDwellTimer) {
          clearTimeout(submenuDwellTimer);
          submenuDwellTimer = null;
          submenuDwellTarget = null;
        }
        if (submenuCloseTimer) {
          clearTimeout(submenuCloseTimer);
          submenuCloseTimer = null;
        }
        return;
      }

      if (submenuAimState && !submenuAimState.enteredSubmenu && !isPointerProtectedBySafeTriangle(pt)) {
        for (const [subKey, entry] of activeMenuSubmenus.entries()) {
          if (subKey === openSubmenuKey) continue;
          const r = readElementRect(entry.triggerEl);
          if (r && isPointInRect(pt, r, 0)) {
            setOpenSubmenu(subKey, { anchorPoint: pt });
            return;
          }
        }
        if (submenuDwellTarget === '__plain__') {
          clearSubmenuTimers();
          setOpenSubmenu(null);
        }
      }
    };
    const onGlobalMenuPointerDown = (e) => {
      if (!openMenuKey) return;
      if (isEventInsideActiveMenu(e)) return;
      dismissOpenMenusInDom();
    };
    const onGlobalMenuKeyDown = (e) => {
      if (!openMenuKey || !activeMenuEl) return;
      const key = e?.key;
      if (!key) return;
      if (key === 'Escape') {
        e._agyMenuHandled = true;
        e?.preventDefault?.();
        e?.stopPropagation?.();
        e?.stopImmediatePropagation?.();
        if (openSubmenuKey) {
          const entry = activeMenuSubmenus.get(openSubmenuKey);
          setOpenSubmenu(null);
          if (entry?.triggerEl && typeof entry.triggerEl.focus === 'function') {
            try { entry.triggerEl.focus(); } catch {}
          }
        } else {
          dismissOpenMenusInDom({ restoreFocus: true });
        }
        return;
      }
      if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'ArrowRight' && key !== 'ArrowLeft') return;
      const activeEl = menuShadowRoot?.activeElement || doc?.activeElement || null;
      const openSubEntry = openSubmenuKey ? activeMenuSubmenus.get(openSubmenuKey) : null;
      const inSubmenu = Boolean(openSubEntry?.submenuEl && activeEl && openSubEntry.submenuEl.contains?.(activeEl));
      const scopeEl = inSubmenu ? openSubEntry.submenuEl : activeMenuEl;
      const items = Array.from(scopeEl.querySelectorAll?.('button.agy-sb-menu-item') || []).filter((btn) => !btn.disabled);
      if (items.length === 0) return;
      const curIdx = items.indexOf(activeEl);
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        const delta = key === 'ArrowDown' ? 1 : -1;
        const nextIdx = curIdx < 0 ? (delta > 0 ? 0 : items.length - 1) : (curIdx + delta + items.length) % items.length;
        try { items[nextIdx]?.focus?.(); } catch {}
        return;
      }
      if (key === 'ArrowRight' && !inSubmenu && activeEl) {
        const subKey = activeEl.getAttribute?.('data-submenu-trigger');
        if (subKey && activeMenuSubmenus.has(subKey)) {
          e?.preventDefault?.();
          e?.stopPropagation?.();
          setOpenSubmenu(subKey, { focusFirst: true });
        }
        return;
      }
      if (key === 'ArrowLeft' && inSubmenu && openSubEntry) {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        setOpenSubmenu(null);
        try { openSubEntry.triggerEl?.focus?.(); } catch {}
      }
    };
    doc.addEventListener('visibilitychange', onVis);
    doc.addEventListener('pointermove', onGlobalMenuPointerMove, true);
    doc.addEventListener('mousemove', onGlobalMenuPointerMove, true);
    doc.addEventListener('pointerdown', onGlobalMenuPointerDown, true);
    doc.addEventListener('mousedown', onGlobalMenuPointerDown, true);
    doc.addEventListener('keydown', onGlobalMenuKeyDown, true);
    disposers.push(() => {
      doc.removeEventListener('visibilitychange', onVis);
      doc.removeEventListener('pointermove', onGlobalMenuPointerMove, true);
      doc.removeEventListener('mousemove', onGlobalMenuPointerMove, true);
      doc.removeEventListener('pointerdown', onGlobalMenuPointerDown, true);
      doc.removeEventListener('mousedown', onGlobalMenuPointerDown, true);
      doc.removeEventListener('keydown', onGlobalMenuKeyDown, true);
    });
  }

  function buildWorktreeSessionsMap() {
    const map = new Map();
    const list = Array.isArray(orgState.worktreeSessions) ? orgState.worktreeSessions : [];
    for (const rec of list) {
      if (!rec?.worktreePath) continue;
      map.set(normalizePathForCompare(rec.worktreePath), rec);
    }
    return map;
  }

  function resolveSessionRingState(session, wtRecord = null) {
    if (!session) return { state: 'idle', pendingCount: 0, errorSummary: '' };
    if (session.needsAttention || (wtRecord?.status === 'needs_approval' && wtRecord?.sessionId === session.cascadeId)) {
      const pendingCount = Array.isArray(wtRecord?.pendingApprovalIds) ? wtRecord.pendingApprovalIds.length : 1;
      return { state: 'needs_approval', pendingCount: Math.max(1, pendingCount), errorSummary: '' };
    }
    if (session.isRunning) {
      return { state: 'running', pendingCount: 0, errorSummary: '' };
    }
    if (session.error || session.status === 'error') {
      return { state: 'error', pendingCount: 0, errorSummary: String(session.errorSummary || session.error || '') };
    }
    if (session.unread) {
      return { state: 'done', pendingCount: 0, errorSummary: '' };
    }
    return { state: 'idle', pendingCount: 0, errorSummary: '' };
  }

  function resolveWorktreeRingState(wt, wtSessions = [], wtRecord = null) {
    let best = { state: 'idle', pendingCount: 0, errorSummary: '' };
    const consider = (cand) => {
      if ((RING_STATUS_PRIORITY[cand.state] || 1) > (RING_STATUS_PRIORITY[best.state] || 1)) {
        best = cand;
      } else if (cand.state === 'needs_approval' && best.state === 'needs_approval') {
        best.pendingCount = Math.max(best.pendingCount, cand.pendingCount);
      }
    };
    if (wtRecord) {
      const hostStatus = RING_STATUS_PRIORITY[wtRecord.status] ? wtRecord.status : 'idle';
      if (hostStatus !== 'done' || !dismissedDoneWorktrees.has(wt.worktreeId)) {
        consider({
          state: hostStatus,
          pendingCount: Array.isArray(wtRecord.pendingApprovalIds) ? wtRecord.pendingApprovalIds.length : (hostStatus === 'needs_approval' ? 1 : 0),
          errorSummary: String(wtRecord.errorSummary || wtRecord.error || '')
        });
      }
    }
    for (const s of wtSessions) {
      consider(resolveSessionRingState(s, wtRecord));
    }
    return best;
  }

  function buildStateGlyphEl(state, pendingCount = 0, errorSummary = '') {
    if (state === 'idle') return null;
    const glyph = buildEl('span', 'agy-sb-state-glyph');
    glyph.setAttribute('data-state', state);
    glyph.setAttribute('aria-hidden', 'true');
    if (state === 'needs_approval') {
      glyph.textContent = '◆';
      glyph.setAttribute('title', pendingCount > 1 ? t('ring.needsApproval', { count: pendingCount }) : t('ring.needsApprovalSingle'));
    } else if (state === 'running') {
      glyph.textContent = '●';
      glyph.setAttribute('title', t('ring.running'));
    } else if (state === 'error') {
      glyph.textContent = '▲';
      glyph.setAttribute('title', errorSummary ? t('ring.errorWithSummary', { summary: errorSummary }) : t('ring.error'));
    } else if (state === 'done') {
      glyph.textContent = '●';
      glyph.setAttribute('title', t('ring.done'));
    }
    return glyph;
  }

  function appendNotificationRing(row, ringInfo) {
    const state = ringInfo?.state || 'idle';
    row.setAttribute('data-ring-state', state);
    if (state === 'running') {
      row.setAttribute('aria-busy', 'true');
      const runningRing = buildEl('span', 'agy-sb-running-ring');
      runningRing.setAttribute('aria-hidden', 'true');
      runningRing.setAttribute('data-paused', isWindowBlurred ? 'true' : 'false');
      row.appendChild(runningRing);
    } else if (state === 'needs_approval') {
      const appRing = buildEl('span', 'agy-sb-ring-needs-approval');
      appRing.setAttribute('aria-hidden', 'true');
      appRing.setAttribute('data-paused', isWindowBlurred ? 'true' : 'false');
      row.appendChild(appRing);
    } else if (state === 'error') {
      const errRing = buildEl('span', 'agy-sb-ring-error');
      errRing.setAttribute('aria-hidden', 'true');
      row.appendChild(errRing);
      if (ringInfo.errorSummary) {
        row.setAttribute('title', t('ring.errorWithSummary', { summary: ringInfo.errorSummary }));
      }
    }
  }

  async function focusApprovalsOrToast() {
    try {
      if (typeof ctx?.services?.call === 'function') {
        const res = await ctx.services.call('approvals', 'open', []);
        if (res) return true;
      }
    } catch {}
    try {
      const cmdsAny = /** @type {any} */ (ctx?.commands);
      if (typeof cmdsAny?.run === 'function') {
        const res = await cmdsAny.run('approvals.open', []);
        if (res) return true;
      }
    } catch {}
    toastBanner = { tone: 'warn', text: t('toast.approvalsUnavailable') };
    render();
    return false;
  }

  async function openBackgroundWorktree(proj, wt, wtRecord) {
    const sessionId = wtRecord?.sessionId;
    const agentSource = wtRecord?.agentSource || 'antigravity';
    if (!sessionId) return false;
    const res = await (/** @type {any} */ (ctx.bridge)).post('/worktree/background-inspect', {
      agentSource,
      sessionId,
      worktreePath: wt.path
    });
    if (!res?.ok) return false;

    if (agentSource === 'antigravity' && res.lsIndexed) {
      const windowWs = orgState.hostWindowWorkspace || '';
      const normWt = normalizeWsComparePath(wt.path);
      const normWin = normalizeWsComparePath(windowWs);
      if (normWt && normWin && normWt !== normWin) {
        guidanceBanner = {
          cascadeId: sessionId,
          worktreePath: normalizePathForCompare(wt.path) || wt.path,
          windowPath: normalizePathForCompare(windowWs) || t('guidance.unknownWindow'),
          pcWebUrl: orgState.pcWebUrl || null
        };
        render();
        return true;
      }
      await navigateSessionViaSpa(sessionId);
      render();
      return true;
    }

    startDraftSession({
      projectId: proj.id,
      nativeProjectId: wt.nativeProjectId || (wt.isMain ? proj.nativeProjectId : null) || null,
      parentNativeProjectId: wt.nativeParentProjectId || proj.nativeProjectId || null,
      nativeEnvironmentId: wt.nativeEnvironmentId || null,
      nativeEnvironmentName: wt.nativeEnvironmentName || null,
      projectName: proj.name || proj.rootPath || proj.id,
      worktreeId: wt.worktreeId,
      worktreePath: wt.path,
      workspaceUri: wt.uri || '',
      branch: wt.branch || '',
      isMainWorktree: Boolean(wt.isMain)
    });
    backgroundTranscriptBanner = {
      agentSource,
      sessionId,
      worktreePath: wt.path,
      adapterId: res.adapterId || wtRecord?.adapterId || null,
      title: res.title || wt.branch || wt.path,
      isRunning: Boolean(res.isRunning || wtRecord?.status === 'running'),
      messages: Array.isArray(res.messages) ? res.messages : [],
      handoff: res.handoff || null
    };
    render();
    return true;
  }

  async function triggerRemoveWorktree(repoRoot, wt, { force = false } = {}) {
    if (!wt?.path || removingWorktrees.has(wt.worktreeId)) return;
    removingWorktrees.add(wt.worktreeId);
    if (dirtyWorktreeBanner?.worktreeId === wt.worktreeId) {
      dirtyWorktreeBanner = null;
    }
    render();
    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/worktree/mutate', {
        root: repoRoot,
        action: 'remove',
        path: wt.path,
        force,
        approvalTimeoutMs: 300000
      });
      if (res?.ok) {
        const recId = res.recoveryPointId ? String(res.recoveryPointId).slice(0, 8) : 'saved';
        toastBanner = { tone: 'success', text: t('toast.worktreeRemovedWithRecovery', { id: recId }) };
        await refreshBootstrap({ refreshWorktrees: true });
      } else if (res?.error === 'GIT_WORKTREE_DIRTY') {
        const d = res.details || {};
        dirtyWorktreeBanner = {
          worktreeId: wt.worktreeId,
          repoRoot,
          path: wt.path,
          uncommittedCount: Number(d.uncommittedCount) || 0,
          unpushedCount: Number(d.unpushedCount) || 0
        };
        render();
      } else if (res?.error === 'APPROVAL_REJECTED' || res?.error === 'APPROVAL_CANCELLED') {
        toastBanner = { tone: 'info', text: t('toast.worktreeRemovalCancelled') };
        render();
      } else {
        toastBanner = { tone: 'error', text: translateError(res?.error, 'error.worktreeRemoveFailed') };
        render();
      }
    } finally {
      removingWorktrees.delete(wt.worktreeId);
      render();
    }
  }

  async function activateSessionRow(session) {
    if (draftSession) {
      cancelDraftSession({ silent: true });
    }
    if (activeSessionId !== session.cascadeId) {
      manualCollapseOverrides.clear();
    }
    activeSessionId = session.cascadeId;
    activeNavKey = null;
    syncNavActiveState();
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
    const isSameWindowCandidate = Boolean(
      normWindowWs && (
        normSessionWs === normWindowWs
        || (session.isSwarmWorker && Array.isArray(session.workspaces) && session.workspaces.some((ws) => {
          const u = ws?.workspaceFolderAbsoluteUri || ws?.workspaceUri || '';
          return Boolean(u && normalizeWsComparePath(u) === normWindowWs);
        }))
        || (session.isSwarmWorker && session.projectId && (() => {
          const p = orgState.projects.find((pr) => pr.id === session.projectId);
          const repoRoot = p?.repoRootPath || p?.rootPath || '';
          return Boolean(repoRoot && normalizeWsComparePath(repoRoot) === normWindowWs);
        })())
      )
    );
    const isCrossWorkspace = Boolean(
      normSessionWs && normWindowWs && !isSameWindowCandidate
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
    transientExpandedIds.clear();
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
    transientExpandedIds.clear();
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
      const res = await (/** @type {any} */ (ctx.bridge)).post('/org/reorder', {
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
      const res = await (/** @type {any} */ (ctx.bridge)).post('/org/reorder', {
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
        return archiveProjectAction({
          id: src.id,
          rootPath: src.rootPath || '',
          name: src.projectName || ''
        }, true);
      }

      if (src.containerId === '__pinned_projects__' && dropTarget.containerId === '__pinned_projects__') {
        const curPinned = getProjectIdsInContainer('__pinned_projects__', 'pinned');
        const nextPinned = reorderArray(curPinned, src.id, dropTarget.targetId, dropTarget.position || 'before');
        const pinRes = await (/** @type {any} */ (ctx.bridge)).post('/org/reorder', {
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
        const srcProj = orgState.projects.find((p) => p.id === src.id);
        const unarchRes = await (/** @type {any} */ (ctx.bridge)).post('/org/project', {
          action: 'unarchive',
          id: src.id,
          archived: false,
          groupId: destContainer === '__ungrouped__' ? null : destContainer,
          rootPath: src.rootPath || srcProj?.rootPath || '',
          workspaceUri: srcProj?.uri || '',
          projectName: src.projectName || srcProj?.name || '',
          ...(Array.isArray(srcProj?.mergedProjectIds) && srcProj.mergedProjectIds.length > 0
            ? { mergedProjectIds: srcProj.mergedProjectIds }
            : {}),
          ...(srcProj?.nativeProjectId ? { nativeProjectId: srcProj.nativeProjectId } : {})
        });
        if (!unarchRes?.ok) {
          toastBanner = { tone: 'error', text: translateError(unarchRes?.error, 'error.archiveProjectFailed') };
          render();
          return unarchRes;
        }
        applyLocalProjectArchiveResult(src.id, false, unarchRes, { isOptimistic: false });
        markArchiveVisualFeedback(`project:${src.id}`);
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
      const res = await (/** @type {any} */ (ctx.bridge)).post('/org/reorder', {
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
        await refreshBootstrap({ orgOnly: true, force: true });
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

  /** @param {{ label?: string; iconSvg?: string; action?: string; tone?: string; disabled?: boolean; title?: string; onClick?: (e?: any) => void }} [opts] */
  function buildMenuItemEl({ label = '', iconSvg = '', action = '', tone = '', disabled = false, title = '', onClick } = {}) {
    const btn = buildEl('button', 'agy-sb-menu-item');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    if (action) btn.setAttribute('data-action', action);
    if (tone) btn.setAttribute('data-tone', tone);
    btn.setAttribute('title', title || label);
    if (disabled) btn.disabled = true;
    if (iconSvg) {
      btn.appendChild(buildIconEl('span', 'agy-sb-menu-icon', iconSvg));
    }
    btn.appendChild(buildEl('span', 'agy-sb-menu-label', label));
    if (collectingMenuSubmenus) {
      btn.addEventListener('mouseenter', (e) => {
        const pt = (Number.isFinite(Number(e?.clientX)) && Number.isFinite(Number(e?.clientY)))
          ? { x: Number(e.clientX), y: Number(e.clientY) }
          : null;
        handleHoverPlainMenuItem(pt);
      });
    }
    if (typeof onClick === 'function') {
      btn.addEventListener('click', onClick);
    }
    return btn;
  }

  /** @param {{ label?: string; iconSvg?: string; submenuKey?: string; action?: string; items?: any[] }} [opts] */
  function buildSubmenuEl({ label = '', iconSvg = '', submenuKey = '', action = '', items = [] } = {}) {
    const wrap = buildEl('div', 'agy-sb-submenu-wrap');
    const isOpen = Boolean(submenuKey && openSubmenuKey === submenuKey);
    wrap.setAttribute('data-submenu-open', isOpen ? 'true' : 'false');
    if (submenuKey) wrap.setAttribute('data-submenu-key', submenuKey);

    const trigger = buildEl('button', 'agy-sb-menu-item');
    trigger.type = 'button';
    trigger.setAttribute('role', 'menuitem');
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('title', label);
    if (action) trigger.setAttribute('data-action', action);
    if (submenuKey) trigger.setAttribute('data-submenu-trigger', submenuKey);
    trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (iconSvg) {
      trigger.appendChild(buildIconEl('span', 'agy-sb-menu-icon', iconSvg));
    }
    trigger.appendChild(buildEl('span', 'agy-sb-menu-label', label));
    trigger.appendChild(buildIconEl('span', 'agy-sb-menu-chevron', ICON_CHEVRON_SVG));
    trigger.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const pt = (Number.isFinite(Number(e?.clientX)) && Number.isFinite(Number(e?.clientY)))
        ? { x: Number(e.clientX), y: Number(e.clientY) }
        : lastMenuPointerPos;
      if (activeMenuSubmenus.has(submenuKey)) {
        setOpenSubmenu(openSubmenuKey === submenuKey ? null : submenuKey, { anchorPoint: pt });
      } else {
        openSubmenuKey = openSubmenuKey === submenuKey ? null : submenuKey;
        render();
      }
    });
    trigger.addEventListener('mouseenter', (e) => {
      const pt = (Number.isFinite(Number(e?.clientX)) && Number.isFinite(Number(e?.clientY)))
        ? { x: Number(e.clientX), y: Number(e.clientY) }
        : null;
      if (activeMenuSubmenus.has(submenuKey)) {
        handleHoverSubmenuTrigger(submenuKey, pt);
      }
    });
    trigger.addEventListener('mouseleave', () => {
      if (openSubmenuKey === submenuKey) {
        lockActiveSafeTriangle();
      }
    });
    wrap.appendChild(trigger);

    const sub = buildEl('div', 'agy-sb-submenu');
    sub.setAttribute('role', 'menu');
    sub.setAttribute('data-flyout', 'true');
    if (submenuKey) sub.setAttribute('data-submenu-for', submenuKey);
    sub.setAttribute('data-submenu-open', isOpen ? 'true' : 'false');
    sub.addEventListener('mouseenter', () => {
      clearSubmenuTimers();
      if (submenuAimState && submenuAimState.submenuKey === submenuKey) {
        submenuAimState.enteredSubmenu = true;
        submenuAimState.locked = false;
        syncSafeTriangleAttrs();
      }
    });
    const prevCollector = collectingMenuSubmenus;
    collectingMenuSubmenus = null;
    try {
      for (const item of items) {
        sub.appendChild(buildMenuItemEl(item));
      }
    } finally {
      collectingMenuSubmenus = prevCollector;
    }

    if (collectingMenuSubmenus && submenuKey) {
      collectingMenuSubmenus.push({ submenuKey, wrapEl: wrap, triggerEl: trigger, submenuEl: sub });
    } else {
      wrap.appendChild(sub);
    }
    return wrap;
  }

  /** @param {{ currentIcon?: string | null; onSelect?: (icon: string) => void; onClear?: () => void; testPrefix?: string }} [opts] */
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
    newGrpBtnEl = buildHeaderIconButton({
      action: 'new-group',
      svg: ICON_NEW_GROUP_SVG,
      label: t('action.newGroup'),
      tooltipAlign: 'center'
    });
    newGrpBtnEl.addEventListener('click', () => {
      openNewGroupModal();
    });
    toolbar.appendChild(newGrpBtnEl);

    newProjBtnEl = buildHeaderIconButton({
      action: 'new-project',
      svg: ICON_NEW_PROJECT_SVG,
      label: t('action.newProject'),
      tooltipAlign: 'center'
    });
    newProjBtnEl.addEventListener('click', () => {
      openNewProjectModal();
    });
    toolbar.appendChild(newProjBtnEl);

    customizeBtnEl = buildHeaderIconButton({
      action: 'customize-sidebar',
      svg: ICON_SLIDERS_SVG,
      label: t('customize.title'),
      tooltipAlign: 'end'
    });
    customizeBtnEl.setAttribute('aria-expanded', customizePopoverOpen ? 'true' : 'false');
    syncCustomizeFilterIndicator();
    customizeBtnEl.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      customizePopoverOpen = !customizePopoverOpen;
      customizeBtnEl?.setAttribute?.('aria-expanded', customizePopoverOpen ? 'true' : 'false');
      syncCustomizePopover();
    });
    toolbar.appendChild(customizeBtnEl);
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
    customizePopoverEl = buildEl('div', 'agy-sb-customize-popover');
    customizePopoverEl.setAttribute('data-popover', 'customize-sidebar');
    customizePopoverEl.hidden = !customizePopoverOpen;
    header.appendChild(customizePopoverEl);
    return header;
  }

  function syncPopoverRefreshBtnState() {
    if (!popoverRefreshBtnEl) return;
    popoverRefreshBtnEl.disabled = worktreeRefreshInFlight;
    popoverRefreshBtnEl.setAttribute('data-loading', worktreeRefreshInFlight ? 'true' : 'false');
    popoverRefreshBtnEl.setAttribute('aria-busy', worktreeRefreshInFlight ? 'true' : 'false');
  }

  function syncCustomizePopover() {
    if (!customizePopoverEl) return;
    customizePopoverEl.hidden = !customizePopoverOpen;
    if (!customizePopoverOpen) {
      customizePopoverEl.textContent = '';
      popoverRefreshBtnEl = null;
      return;
    }
    customizePopoverEl.textContent = '';
    popoverRefreshBtnEl = null;

    const head = buildEl('div', 'agy-sb-customize-header');
    head.appendChild(buildEl('span', '', t('customize.title')));
    const closeBtn = buildIconEl('button', 'agy-sb-btn agy-sb-btn-icon', ICON_CLOSE_SVG);
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', t('action.close'));
    closeBtn.addEventListener('click', () => {
      customizePopoverOpen = false;
      customizeBtnEl?.setAttribute?.('aria-expanded', 'false');
      syncCustomizePopover();
    });
    head.appendChild(closeBtn);
    customizePopoverEl.appendChild(head);

    const addPillSection = (labelText, attrName, options, currentVal, onSelect) => {
      const sec = buildEl('div', 'agy-sb-customize-section');
      sec.appendChild(buildEl('div', 'agy-sb-customize-label', labelText));
      const pills = buildEl('div', 'agy-sb-customize-pills');
      for (const opt of options) {
        const btn = buildEl('button', 'agy-sb-customize-pill', opt.label);
        btn.type = 'button';
        const isActive = currentVal === opt.value;
        btn.setAttribute(attrName, opt.value);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        btn.setAttribute('data-active', isActive ? 'true' : 'false');
        btn.addEventListener('click', async () => {
          await onSelect(opt.value);
          syncCustomizePopover();
          render();
        });
        pills.appendChild(btn);
      }
      sec.appendChild(pills);
      customizePopoverEl.appendChild(sec);
    };

    addPillSection(
      t('customize.organizeBy'),
      'data-organize-option',
      [
        { value: 'projects', label: t('customize.organizeProjects') },
        { value: 'status', label: t('customize.organizeStatus') }
      ],
      settings.organizeBy,
      async (val) => {
        settings.organizeBy = val;
        syncCustomizeFilterIndicator();
        await ctx?.settings?.update?.({ organizeBy: val }).catch(() => null);
      }
    );

    addPillSection(
      t('customize.sortBy'),
      'data-sort-option',
      [
        { value: 'manual', label: t('customize.sortManual') },
        { value: 'latestReply', label: t('customize.sortLatestReply') }
      ],
      settings.autoSortByLatestReply ? 'latestReply' : 'manual',
      async (val) => {
        const flag = val === 'latestReply';
        settings.autoSortByLatestReply = flag;
        await ctx?.settings?.update?.({ autoSortByLatestReply: flag }).catch(() => null);
      }
    );

    addPillSection(
      t('customize.statusFilter'),
      'data-filter-option',
      [
        { value: 'all', label: t('customize.filterAll') },
        { value: 'unread', label: t('customize.filterUnread') },
        { value: 'running', label: t('customize.filterRunning') },
        { value: 'waiting', label: t('customize.filterWaiting') },
        { value: 'idle', label: t('customize.filterIdle') }
      ],
      settings.statusFilter,
      async (val) => {
        settings.statusFilter = val;
        syncCustomizeFilterIndicator();
        await ctx?.settings?.update?.({ statusFilter: val }).catch(() => null);
      }
    );

    const currentExposure = !settings.worktreeExposureEnabled
      ? 'off'
      : (settings.worktreeExposureMode === 'active' ? 'active' : 'all');
    addPillSection(
      t('customize.worktreeExposure'),
      'data-exposure-option',
      [
        { value: 'all', label: t('customize.exposureAll') },
        { value: 'active', label: t('customize.exposureActive') },
        { value: 'off', label: t('customize.exposureOff') }
      ],
      currentExposure,
      async (val) => {
        if (val === 'off') {
          settings.worktreeExposureEnabled = false;
          await ctx?.settings?.update?.({ worktreeExposureEnabled: false }).catch(() => null);
        } else {
          settings.worktreeExposureEnabled = true;
          settings.worktreeExposureMode = val;
          await ctx?.settings?.update?.({ worktreeExposureEnabled: true, worktreeExposureMode: val }).catch(() => null);
        }
        await refreshBootstrap({ refreshWorktrees: true });
      }
    );

    const addToggleRow = (labelText, checked, fieldAttr, onChange) => {
      const row = buildEl('label', 'agy-sb-customize-toggle');
      row.appendChild(buildEl('span', '', labelText));
      const cb = buildEl('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(checked);
      cb.setAttribute(fieldAttr, 'true');
      cb.addEventListener('change', async () => {
        await onChange(Boolean(cb.checked));
      });
      row.appendChild(cb);
      customizePopoverEl.appendChild(row);
    };

    addToggleRow(
      t('customize.showCliSessions'),
      settings.includeCliSessions,
      'data-customize-cli-sessions',
      async (checked) => {
        settings.includeCliSessions = checked;
        await ctx?.settings?.update?.({ includeCliSessions: checked }).catch(() => null);
        await refreshBootstrap();
      }
    );

    addToggleRow(
      t('customize.showWorktreeSwarmWorkers'),
      settings.showWorktreeSwarmWorkers,
      'data-customize-worktree-swarm-workers',
      async (checked) => {
        settings.showWorktreeSwarmWorkers = checked;
        await ctx?.settings?.update?.({ showWorktreeSwarmWorkers: checked }).catch(() => null);
        await refreshBootstrap();
      }
    );

    addToggleRow(
      t('customize.autoNameWorktrees'),
      settings.autoNameWorktrees,
      'data-customize-auto-name-worktrees',
      async (checked) => {
        settings.autoNameWorktrees = checked;
        await ctx?.settings?.update?.({ autoNameWorktrees: checked }).catch(() => null);
        await refreshBootstrap();
      }
    );

    addToggleRow(
      t('customize.showCliTrustedProjects'),
      settings.includeCliTrustedProjects,
      'data-customize-cli-projects',
      async (checked) => {
        settings.includeCliTrustedProjects = checked;
        await ctx?.settings?.update?.({ includeCliTrustedProjects: checked }).catch(() => null);
        await refreshBootstrap();
      }
    );

    const actionsWrap = buildEl('div', 'agy-sb-customize-actions');
    popoverRefreshBtnEl = buildIconEl('button', 'agy-sb-btn agy-sb-customize-action-btn', ICON_REFRESH_SVG);
    popoverRefreshBtnEl.type = 'button';
    popoverRefreshBtnEl.setAttribute('data-action', 'refresh-worktrees');
    popoverRefreshBtnEl.setAttribute('aria-label', t('action.refreshWorktrees'));
    popoverRefreshBtnEl.appendChild(buildEl('span', '', t('action.refreshWorktrees')));
    syncPopoverRefreshBtnState();
    popoverRefreshBtnEl.addEventListener('click', () => {
      if (worktreeRefreshInFlight) return;
      worktreeRefreshInFlight = true;
      syncPopoverRefreshBtnState();
      void refreshBootstrap({ refreshWorktrees: true }).finally(() => {
        worktreeRefreshInFlight = false;
        syncPopoverRefreshBtnState();
      });
    });
    actionsWrap.appendChild(popoverRefreshBtnEl);
    customizePopoverEl.appendChild(actionsWrap);
  }

  function buildNavSection() {
    const nav = buildEl('nav', 'agy-sb-nav');
    nav.setAttribute('data-section', 'sidebar-nav');

    customizationsNavBtnEl = buildEl('button', 'agy-sb-nav-btn');
    customizationsNavBtnEl.type = 'button';
    customizationsNavBtnEl.setAttribute('data-action', 'open-customizations');
    customizationsNavBtnEl.setAttribute('data-nav-item', 'customizations');
    customizationsNavBtnEl.setAttribute('data-active', 'false');
    customizationsNavBtnEl.setAttribute('aria-label', t('nav.customizations'));
    customizationsNavBtnEl.setAttribute('title', t('nav.customizations'));
    customizationsNavBtnEl.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_CUSTOMIZATIONS_SVG));
    customizationsNavLabelEl = buildEl('span', 'agy-sb-label', t('nav.customizations'));
    customizationsNavBtnEl.appendChild(customizationsNavLabelEl);
    customizationsNavBtnEl.addEventListener('click', () => {
      void openNavEntry('customizations');
    });

    automationsNavBtnEl = buildEl('button', 'agy-sb-nav-btn');
    automationsNavBtnEl.type = 'button';
    automationsNavBtnEl.setAttribute('data-action', 'open-automations');
    automationsNavBtnEl.setAttribute('data-nav-item', 'automations');
    automationsNavBtnEl.setAttribute('data-active', 'false');
    automationsNavBtnEl.setAttribute('aria-label', t('nav.automations'));
    automationsNavBtnEl.setAttribute('title', t('nav.automations'));
    automationsNavBtnEl.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_AUTOMATIONS_SVG));
    automationsNavLabelEl = buildEl('span', 'agy-sb-label', t('nav.automations'));
    automationsNavBtnEl.appendChild(automationsNavLabelEl);
    automationsNavBtnEl.addEventListener('click', () => {
      void openNavEntry('automations');
    });

    nav.appendChild(customizationsNavBtnEl);
    nav.appendChild(automationsNavBtnEl);
    return nav;
  }

  function buildFooter() {
    const footer = buildEl('div', 'agy-sb-footer');

    const settingsRow = buildEl('div', 'agy-sb-footer-settings-row');
    settingsBtnEl = buildEl('button', 'agy-sb-footer-btn');
    settingsBtnEl.type = 'button';
    settingsBtnEl.setAttribute('data-action', 'open-settings');
    settingsBtnEl.setAttribute('aria-label', t('action.settings'));
    settingsBtnEl.setAttribute('title', t('action.settings'));
    settingsBtnEl.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_HOST_SETTINGS_SVG));
    settingsBtnLabelEl = buildEl('span', 'agy-sb-label', t('action.settings'));
    settingsBtnEl.appendChild(settingsBtnLabelEl);
    settingsBtnEl.addEventListener('click', () => {
      const trigger = ctx?.anchors?.query?.('settings.openTrigger')
        || doc?.querySelector?.('[data-testid="settings-button"], [data-testid="open-settings-button"]');
      if (trigger && typeof trigger.click === 'function') {
        trigger.click();
      } else {
        openSidebarPluginSettings();
      }
    });

    sidebarSettingsBtnEl = buildIconEl('button', 'agy-sb-host-settings-btn', ICON_HOST_SETTINGS_SVG);
    sidebarSettingsBtnEl.type = 'button';
    sidebarSettingsBtnEl.setAttribute('data-action', 'open-sidebar-settings');
    sidebarSettingsBtnEl.setAttribute('title', t('action.sidebarSettings'));
    sidebarSettingsBtnEl.setAttribute('aria-label', t('action.sidebarSettings'));
    sidebarSettingsBtnEl.addEventListener('click', () => {
      openSidebarPluginSettings();
    });

    const switchGroup = buildEl('div', 'agy-sb-view-switch-group');
    enhancedNativeLabelEl = buildEl('span', 'agy-sb-view-switch-label', t('mode.native'));
    enhancedNativeLabelEl.setAttribute('data-view-label', 'native');
    enhancedNativeLabelEl.setAttribute('data-active', 'false');
    enhancedNativeLabelEl.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      void setViewMode('native');
    });

    backToNativeBtnEl = buildEl('button', 'agy-sb-view-switch');
    backToNativeBtnEl.type = 'button';
    backToNativeBtnEl.setAttribute('role', 'switch');
    backToNativeBtnEl.setAttribute('aria-checked', 'true');
    backToNativeBtnEl.setAttribute('data-action', 'switch-to-native');
    backToNativeBtnEl.setAttribute('aria-label', t('action.switchToNative'));
    backToNativeBtnEl.setAttribute('title', t('action.switchToNative'));
    const backThumb = buildEl('span', 'agy-sb-view-switch-thumb');
    backThumb.setAttribute('aria-hidden', 'true');
    backToNativeBtnEl.appendChild(backThumb);
    backToNativeBtnEl.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      void setViewMode('native');
    });

    enhancedEnhancedLabelEl = buildEl('span', 'agy-sb-view-switch-label', t('mode.enhanced'));
    enhancedEnhancedLabelEl.setAttribute('data-view-label', 'enhanced');
    enhancedEnhancedLabelEl.setAttribute('data-active', 'true');

    switchGroup.appendChild(enhancedNativeLabelEl);
    switchGroup.appendChild(backToNativeBtnEl);
    switchGroup.appendChild(enhancedEnhancedLabelEl);

    settingsRow.appendChild(settingsBtnEl);
    settingsRow.appendChild(sidebarSettingsBtnEl);
    settingsRow.appendChild(switchGroup);

    footer.appendChild(settingsRow);
    return footer;
  }

  function ensureNativeToggleHost(rootEl) {
    if (!rootEl || !doc?.createElement) return;
    if (!nativeToggleHostEl) {
      const existing = rootEl.querySelector?.('#agy-sidebar-native-toggle-root');
      nativeToggleHostEl = existing || doc.createElement('div');
      nativeToggleHostEl.id = 'agy-sidebar-native-toggle-root';
      nativeToggleHostEl.setAttribute('data-agy-plugin', ctx.pluginId || 'agy-daddy.sidebar');
      nativeToggleShadowRoot = nativeToggleHostEl.shadowRoot || nativeToggleHostEl.attachShadow({ mode: 'open' });
      nativeToggleShadowRoot.textContent = '';

      const styleEl = doc.createElement('style');
      styleEl.textContent = NATIVE_TOGGLE_SHADOW_CSS;
      nativeToggleShadowRoot.appendChild(styleEl);

      const nativeControls = buildEl('div', 'agy-sb-native-controls');

      nativeSidebarSettingsBtnEl = buildIconEl('button', 'agy-sb-host-settings-btn', ICON_HOST_SETTINGS_SVG);
      nativeSidebarSettingsBtnEl.type = 'button';
      nativeSidebarSettingsBtnEl.setAttribute('data-action', 'open-sidebar-settings');
      nativeSidebarSettingsBtnEl.setAttribute('title', t('action.sidebarSettings'));
      nativeSidebarSettingsBtnEl.setAttribute('aria-label', t('action.sidebarSettings'));
      nativeSidebarSettingsBtnEl.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        openSidebarPluginSettings();
      });

      const nativeSwitchGroup = buildEl('div', 'agy-sb-view-switch-group');
      nativeNativeLabelEl = buildEl('span', 'agy-sb-view-switch-label', t('mode.native'));
      nativeNativeLabelEl.setAttribute('data-view-label', 'native');
      nativeNativeLabelEl.setAttribute('data-active', 'true');

      enterEnhancedBtnEl = buildEl('button', 'agy-sb-view-switch');
      enterEnhancedBtnEl.type = 'button';
      enterEnhancedBtnEl.setAttribute('role', 'switch');
      enterEnhancedBtnEl.setAttribute('aria-checked', 'false');
      enterEnhancedBtnEl.setAttribute('data-action', 'switch-to-enhanced');
      enterEnhancedBtnEl.setAttribute('aria-label', t('action.switchToEnhanced'));
      enterEnhancedBtnEl.setAttribute('title', t('action.switchToEnhanced'));
      const enterThumb = buildEl('span', 'agy-sb-view-switch-thumb');
      enterThumb.setAttribute('aria-hidden', 'true');
      enterEnhancedBtnEl.appendChild(enterThumb);
      enterEnhancedBtnEl.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        void setViewMode('enhanced');
      });

      nativeEnhancedLabelEl = buildEl('span', 'agy-sb-view-switch-label', t('mode.enhanced'));
      nativeEnhancedLabelEl.setAttribute('data-view-label', 'enhanced');
      nativeEnhancedLabelEl.setAttribute('data-active', 'false');
      nativeEnhancedLabelEl.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        void setViewMode('enhanced');
      });

      nativeSwitchGroup.appendChild(nativeNativeLabelEl);
      nativeSwitchGroup.appendChild(enterEnhancedBtnEl);
      nativeSwitchGroup.appendChild(nativeEnhancedLabelEl);

      nativeControls.appendChild(nativeSidebarSettingsBtnEl);
      nativeControls.appendChild(nativeSwitchGroup);
      nativeToggleShadowRoot.appendChild(nativeControls);
    }
    if (nativeToggleHostEl.parentElement !== rootEl) {
      rootEl.appendChild(nativeToggleHostEl);
    }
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
    row.setAttribute('data-running', session.isRunning ? 'true' : 'false');
    if (session.isRunning) {
      row.setAttribute('aria-busy', 'true');
    }
    row.setAttribute('data-pinned', session.pinned ? 'true' : 'false');
    row.setAttribute('data-session-source', session.isCli ? 'cli' : (session.isSwarmWorker ? 'swarm-worker' : 'desktop'));
    if (session.isCli) {
      row.setAttribute('data-is-cli', 'true');
    }
    if (session.isSwarmWorker) {
      row.setAttribute('data-swarm-worker', 'true');
      if (session.agentName) {
        row.setAttribute('data-swarm-agent', String(session.agentName));
      }
    }
    row.setAttribute('data-menu-open', isMenuOpen ? 'true' : 'false');
    row.setAttribute('draggable', 'true');

    const zone = session.pinned ? 'pinned' : 'normal';

    row.addEventListener('dragstart', (e) => {
      if (e?.target && e.target !== row && typeof e.target.closest === 'function' && e.target.closest('.agy-sb-row-actions, button, input, select, textarea')) {
        e?.preventDefault?.();
        return;
      }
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

    const wtMap = buildWorktreeSessionsMap();
    const wtRec = session.worktreePath ? wtMap.get(normalizePathForCompare(session.worktreePath)) : null;
    const sessRing = resolveSessionRingState(session, wtRec);
    appendNotificationRing(row, sessRing);
    const sqSummary = settings.enableSideQuestionUnread
      ? sideQuestionTracker.getParentSummary(session.cascadeId)
      : { state: 'idle', runningCount: 0, unreadCount: 0, primaryTargetId: null };
    if (sqSummary.state !== 'idle') {
      row.setAttribute('data-sq-state', sqSummary.state);
    }
    const glyphEl = buildStateGlyphEl(sessRing.state, sessRing.pendingCount, sessRing.errorSummary);
    if (glyphEl) row.appendChild(glyphEl);
    if (sessRing.state === 'needs_approval' && sessRing.pendingCount > 0) {
      const appBadge = buildEl('span', 'agy-sb-approval-badge', String(sessRing.pendingCount));
      appBadge.setAttribute('data-badge', 'approval-count');
      row.appendChild(appBadge);
    }
    if (session.pinned) {
      const pinBadge = buildIconEl('span', 'agy-sb-pin-badge', ICON_PIN_SVG);
      pinBadge.setAttribute('data-badge', 'pinned');
      pinBadge.setAttribute('title', t('session.pinnedBadge'));
      row.appendChild(pinBadge);
    }

    const titleText = resolveSessionDisplayTitle(session, t('session.untitled'));
    const title = buildEl('span', 'agy-sb-label', titleText);
    title.setAttribute('title', titleText);
    row.appendChild(title);
    if (session.isCli) {
      const cliBadge = buildEl('span', 'agy-sb-cli-badge', t('session.cliBadge'));
      cliBadge.setAttribute('data-badge', 'cli');
      cliBadge.setAttribute('title', t('session.cliBadgeTitle'));
      row.appendChild(cliBadge);
    }
    if (session.isSwarmWorker) {
      const workerBadge = buildEl('span', 'agy-sb-swarm-worker-badge', t('session.swarmWorkerBadge'));
      workerBadge.setAttribute('data-badge', 'swarm-worker');
      workerBadge.setAttribute('title', t('session.swarmWorkerTitle', { agent: session.agentName || titleText }));
      row.appendChild(workerBadge);
    }
    if (session.forkedFrom?.conversationId) {
      const forkBadge = buildEl('button', 'agy-sb-fork-badge');
      forkBadge.type = 'button';
      forkBadge.setAttribute('data-badge', 'forked-from');
      forkBadge.setAttribute('data-fork-parent', session.forkedFrom.conversationId);
      const forkTitle = Number.isInteger(session.forkedFrom.stepIndex)
        ? t('session.forkedFromTitle', { id: session.forkedFrom.conversationId.slice(0, 8), step: session.forkedFrom.stepIndex })
        : t('session.forkedFromTitleNoStep', { id: session.forkedFrom.conversationId.slice(0, 8) });
      forkBadge.setAttribute('title', forkTitle);
      forkBadge.appendChild(buildIconEl('span', '', ICON_FORK_SVG));
      forkBadge.appendChild(buildEl('span', '', t('session.forkedFromBadge')));
      forkBadge.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        const parentSession = orgState.sessions.find((s) => s.cascadeId === session.forkedFrom.conversationId);
        if (parentSession) {
          void activateSessionRow(parentSession);
        } else {
          toastBanner = { tone: 'info', text: forkTitle };
          render();
        }
      });
      row.appendChild(forkBadge);
    }

    const meta = buildEl('span', 'agy-sb-meta');
    const statusBox = buildEl('span', 'agy-sb-session-status');
    const hasMainUnreadDot = !session.isRunning && Boolean(session.unread);
    if (sqSummary.state !== 'idle') {
      const sqRing = buildEl('span', 'agy-sb-sq-ring');
      sqRing.setAttribute('data-sq-state', sqSummary.state);
      sqRing.setAttribute('data-paused', isWindowBlurred ? 'true' : 'false');
      const sqTitle = sqSummary.state === 'running'
        ? (sqSummary.runningCount > 1 ? t('sq.runningCount', { count: sqSummary.runningCount }) : t('sq.running'))
        : (sqSummary.unreadCount > 1 ? t('sq.unreadCount', { count: sqSummary.unreadCount }) : t('sq.unread'));
      sqRing.setAttribute('title', sqTitle);
      sqRing.setAttribute('aria-label', sqTitle);
      if (hasMainUnreadDot) {
        sqRing.setAttribute('data-has-main-unread', 'true');
        const unreadDot = buildEl('span', 'agy-sb-unread-dot');
        unreadDot.setAttribute('data-unread', 'true');
        unreadDot.setAttribute('aria-label', t('session.unreadBadge'));
        unreadDot.setAttribute('title', t('session.unreadBadge'));
        sqRing.appendChild(unreadDot);
      }
      statusBox.appendChild(sqRing);
    } else if (hasMainUnreadDot) {
      const unreadDot = buildEl('span', 'agy-sb-unread-dot');
      unreadDot.setAttribute('data-unread', 'true');
      unreadDot.setAttribute('aria-label', t('session.unreadBadge'));
      unreadDot.setAttribute('title', t('session.unreadBadge'));
      statusBox.appendChild(unreadDot);
    }
    const triggerJumpSideQuestion = async (e) => {
      e?.stopPropagation?.();
      openMenuKey = null;
      openSubmenuKey = null;
      const jumpRes = await sideQuestionTracker.jumpToSideQuestion({
        doc,
        parentSession: session,
        sideQuestionId: sqSummary.primaryTargetId,
        activateParent: activateSessionRow,
        isWindowFocused: !isWindowBlurred && !doc?.hidden
      });
      if (jumpRes?.ok) {
        toastBanner = {
          tone: 'info',
          text: jumpRes.focusedTab ? t('toast.sideQuestionFocused') : t('toast.sideQuestionUnavailable')
        };
      }
      render();
    };
    if (sqSummary.state !== 'idle') {
      const jumpLabel = sqSummary.state === 'running' ? t('action.jumpSideQuestionRunning') : t('action.jumpSideQuestion');
      const inlineJumpBtn = buildIconEl('button', 'agy-sb-sq-jump-inline', ICON_SIDE_QUESTION_SVG);
      inlineJumpBtn.type = 'button';
      inlineJumpBtn.setAttribute('data-action', 'jump-side-question');
      inlineJumpBtn.setAttribute('title', jumpLabel);
      inlineJumpBtn.setAttribute('aria-label', jumpLabel);
      inlineJumpBtn.addEventListener('click', triggerJumpSideQuestion);
      statusBox.appendChild(inlineJumpBtn);
    }
    const timeSource = getLatestReplyTimestamp(session);
    const timeLabel = formatRelativeTime(timeSource, activeLocale);
    if (timeLabel) {
      const timeEl = buildEl('span', 'agy-sb-time', timeLabel);
      timeEl.setAttribute('data-role', 'session-time');
      if (timeSource) {
        timeEl.setAttribute('data-timestamp', String(timeSource));
        timeEl.setAttribute('title', String(timeSource));
      }
      statusBox.appendChild(timeEl);
    }
    meta.appendChild(statusBox);

    const rowActions = buildEl('span', 'agy-sb-row-actions');
    if (sqSummary.state !== 'idle') {
      const jumpLabel = sqSummary.state === 'running' ? t('action.jumpSideQuestionRunning') : t('action.jumpSideQuestion');
      const quickJumpBtn = buildIconEl('button', 'agy-sb-icon-btn agy-sb-sq-jump-btn', ICON_SIDE_QUESTION_SVG);
      quickJumpBtn.type = 'button';
      quickJumpBtn.setAttribute('data-action', 'jump-side-question');
      quickJumpBtn.setAttribute('title', jumpLabel);
      quickJumpBtn.setAttribute('aria-label', jumpLabel);
      quickJumpBtn.addEventListener('click', triggerJumpSideQuestion);
      rowActions.appendChild(quickJumpBtn);
    }
    const quickArchiveBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_ARCHIVE_SVG);
    quickArchiveBtn.type = 'button';
    quickArchiveBtn.setAttribute('data-action', 'toggle-archive-session');
    const archLabel = session.archived ? t('action.unarchive') : t('action.archive');
    quickArchiveBtn.setAttribute('title', archLabel);
    quickArchiveBtn.setAttribute('aria-label', archLabel);
    quickArchiveBtn.addEventListener('click', async (e) => {
      e?.stopPropagation?.();
      openMenuKey = null;
      openSubmenuKey = null;
      await toggleSessionArchive(session);
    });
    rowActions.appendChild(quickArchiveBtn);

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
      openSubmenuKey = null;
      await (/** @type {any} */ (ctx.bridge)).post('/org/pin', { type: 'session', id: session.cascadeId, pinned: !session.pinned });
      await refreshBootstrap();
    });
    rowActions.appendChild(quickPinBtn);

    const moreBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    moreBtn.type = 'button';
    moreBtn.setAttribute('data-action', 'session-menu');
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', isMenuOpen ? 'true' : 'false');
    moreBtn.setAttribute('aria-label', t('aria.sessionActions'));
    moreBtn.setAttribute('title', t('aria.sessionActions'));
    rowActions.appendChild(moreBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', () => {
      dismissOpenMenusInDom();
      void activateSessionRow(session);
    });

    const wrap = buildEl('div', 'agy-sb-session-wrap');
    wrap.setAttribute('data-session-id', session.cascadeId);
    wrap.setAttribute('data-archived', session.archived ? 'true' : 'false');
    const sesArchState = archivingSessionStates.get(session.cascadeId) || null;
    if (sesArchState) {
      wrap.setAttribute('data-archiving', sesArchState.targetArchived ? 'archiving' : 'unarchiving');
      wrap.setAttribute('data-archive-phase', sesArchState.phase || 'fading');
    } else if (recentlyEnteredArchiveKeys.has(`session:${session.cascadeId}`)) {
      wrap.setAttribute('data-archive-entered', 'true');
    }
    wrap.appendChild(row);

    const buildSessionMenu = () => {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', String(d));
      const parentProj = session.projectId ? orgState.projects.find((p) => p.id === session.projectId) : null;
      const sessionProjName = String(parentProj?.name || session.projectName || '').trim();

      // Group 1: Rename, Pin, Mark unread/read (aligned with native menu)
      menu.appendChild(buildMenuItemEl({
        label: t('action.rename'),
        iconSvg: ICON_EDIT_SVG,
        action: 'rename-session',
        onClick: () => {
          dismissOpenMenusInDom();
          inlineDialog = {
            kind: 'rename-session',
            cascadeId: session.cascadeId,
            currentTitle: titleText
          };
          render();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: session.pinned ? t('action.unpin') : t('action.pin'),
        iconSvg: ICON_PIN_SVG,
        action: 'pin-session',
        onClick: async () => {
          dismissOpenMenusInDom();
          await (/** @type {any} */ (ctx.bridge)).post('/org/pin', { type: 'session', id: session.cascadeId, pinned: !session.pinned });
          await refreshBootstrap();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: session.unread ? t('action.markRead') : t('action.markUnread'),
        iconSvg: ICON_UNREAD_SVG,
        action: 'toggle-unread-session',
        onClick: async () => {
          dismissOpenMenusInDom();
          await toggleSessionUnread(session);
        }
      }));

      if (session.isSwarmWorker && session.parentConversationId) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.jumpSwarmParent'),
          iconSvg: ICON_SIDE_QUESTION_SVG,
          action: 'jump-swarm-parent',
          onClick: async () => {
            dismissOpenMenusInDom();
            const parentSession = orgState.sessions.find((s) => s.cascadeId === session.parentConversationId);
            if (parentSession) {
              await activateSessionRow(parentSession);
            } else {
              await activateSessionRow({
                cascadeId: session.parentConversationId,
                workspaceUri: session.workspaceUri || '',
                worktreePath: session.worktreePath || '',
                projectId: session.projectId || null,
                workspaces: Array.isArray(session.workspaces) ? session.workspaces : [],
                isSwarmWorker: true
              });
            }
          }
        }));
      }

      if (sqSummary.state !== 'idle') {
        menu.appendChild(buildMenuItemEl({
          label: sqSummary.state === 'running' ? t('action.jumpSideQuestionRunning') : t('action.jumpSideQuestion'),
          iconSvg: ICON_SIDE_QUESTION_SVG,
          action: 'menu-jump-side-question',
          onClick: async (e) => {
            dismissOpenMenusInDom();
            await triggerJumpSideQuestion(e);
          }
        }));
        if (sqSummary.unreadCount > 0) {
          menu.appendChild(buildMenuItemEl({
            label: t('action.markSideQuestionRead'),
            iconSvg: ICON_UNREAD_SVG,
            action: 'mark-side-question-read',
            onClick: () => {
              dismissOpenMenusInDom();
              sideQuestionTracker.markRead(session.cascadeId, null);
              syncSideQuestionState();
              render();
            }
          }));
        }
      }

      menu.appendChild(buildEl('div', 'agy-sb-menu-divider'));

      // Group 2: Copy submenu & Split submenu (aligned with native menu)
      const copyItems = [
        {
          label: t('action.copySessionTitle'),
          action: 'copy-session-title',
          onClick: () => {
            dismissOpenMenusInDom();
            void copyTextToClipboard(titleText, t('toast.copiedText', { text: titleText }));
          }
        },
        {
          label: t('action.copySessionId'),
          action: 'copy-session-id',
          onClick: () => {
            dismissOpenMenusInDom();
            void copyTextToClipboard(session.cascadeId, t('toast.copiedSessionId', { id: session.cascadeId }));
          }
        },
        {
          label: t('action.copyProjectName'),
          action: 'copy-session-project-name',
          disabled: !sessionProjName,
          onClick: () => {
            dismissOpenMenusInDom();
            if (sessionProjName) {
              lastCopiedProjectName = sessionProjName;
              void copyTextToClipboard(sessionProjName, t('toast.copiedProjectName', { name: sessionProjName }));
            }
          }
        }
      ];
      menu.appendChild(buildSubmenuEl({
        label: t('action.copy'),
        iconSvg: ICON_COPY_SVG,
        submenuKey: `${menuKey}:copy`,
        action: 'session-copy-submenu',
        items: copyItems
      }));

      const splitItems = [
        {
          label: t('action.splitRight'),
          action: 'split-session-right',
          onClick: () => {
            dismissOpenMenusInDom();
            void openSessionSplit(session, 'right');
          }
        },
        {
          label: t('action.splitNewWindow'),
          action: 'split-session-new-window',
          disabled: !(session.worktreePath || session.workspaceUri),
          onClick: () => {
            dismissOpenMenusInDom();
            void openSessionSplit(session, 'window');
          }
        },
        ...(orgState.pcWebUrl
          ? [{
              label: t('action.splitPcWeb'),
              action: 'split-session-pc-web',
              onClick: () => {
                dismissOpenMenusInDom();
                void openSessionSplit(session, 'pc-web');
              }
            }]
          : [])
      ];
      menu.appendChild(buildSubmenuEl({
        label: t('action.split'),
        iconSvg: ICON_SPLIT_SVG,
        submenuKey: `${menuKey}:split`,
        action: 'session-split-submenu',
        items: splitItems
      }));

      const canFork = Number(session.stepCount || 0) > 0;
      const runForkAction = async (target) => {
        dismissOpenMenusInDom();
        const forkRes = await (/** @type {any} */ (ctx.bridge)).post('/session/fork', {
          cascadeId: session.cascadeId,
          target
        });
        if (forkRes?.ok && forkRes.cascadeId) {
          toastBanner = { tone: 'info', text: t('toast.forkedSession') };
          await refreshBootstrap({ refreshWorktrees: target === 'FORK_TARGET_NEW_WORKTREE' });
          const created = orgState.sessions.find((s) => s.cascadeId === forkRes.cascadeId);
          if (created) {
            await activateSessionRow(created);
          } else {
            await activateSessionRow({
              cascadeId: forkRes.cascadeId,
              workspaceUri: session.workspaceUri || '',
              worktreePath: session.worktreePath || '',
              title: ''
            });
          }
        } else {
          toastBanner = {
            tone: 'error',
            text: translateError(forkRes?.error, 'error.forkFailed')
          };
          render();
        }
      };

      menu.appendChild(buildSubmenuEl({
        label: t('action.fork'),
        iconSvg: ICON_FORK_SVG,
        submenuKey: `${menuKey}:fork`,
        action: 'session-fork-submenu',
        items: [
          {
            label: t('action.forkCurrentWorkspace'),
            action: 'fork-session-workspace',
            disabled: !canFork,
            title: canFork ? '' : t('action.forkDisabledEmpty'),
            onClick: () => void runForkAction('FORK_TARGET_CURRENT_WORKSPACE')
          },
          {
            label: t('action.forkNewWorktree'),
            action: 'fork-session-worktree',
            disabled: !canFork,
            title: canFork ? '' : t('action.forkDisabledEmpty'),
            onClick: () => void runForkAction('FORK_TARGET_NEW_WORKTREE')
          }
        ]
      }));

      menu.appendChild(buildEl('div', 'agy-sb-menu-divider'));

      // Group 3: Archive, Delete (aligned with native menu)
      menu.appendChild(buildMenuItemEl({
        label: session.archived ? t('action.unarchive') : t('action.archive'),
        iconSvg: ICON_ARCHIVE_SVG,
        action: 'archive-session',
        onClick: async () => {
          dismissOpenMenusInDom();
          await toggleSessionArchive(session);
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.delete'),
        iconSvg: ICON_TRASH_SVG,
        action: 'delete-session',
        tone: 'danger',
        onClick: async () => {
          dismissOpenMenusInDom();
          await deleteSessionAction(session);
        }
      }));

      return menu;
    };

    moreBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const willOpen = openMenuKey !== menuKey;
      dismissOpenMenusInDom();
      if (willOpen) {
        openFlyoutMenu({
          menuKey,
          menuType: 'session',
          anchorEl: moreBtn,
          rowEl: row,
          depth: d,
          buildMenu: buildSessionMenu
        });
      }
    });

    if (openMenuKey === menuKey) {
      pendingRenderMenuSpec = {
        menuKey,
        menuType: 'session',
        anchorEl: moreBtn,
        rowEl: row,
        depth: d,
        buildMenu: buildSessionMenu
      };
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

  function resolveWorktreeRowDisplay(wt) {
    const isBare = Boolean(wt?.bare);
    const wtDirName = normalizePathForCompare(wt?.path).split('/').filter(Boolean).pop() || '';
    const localizedDisplayLabel = wt?.displayLabel === 'Main'
      ? t('wt.mainBadge')
      : (wt?.displayLabel === 'bare' ? t('wt.bareBadge') : wt?.displayLabel);
    const branchDisplay = isBare
      ? ''
      : (wt?.detached
        ? t('wt.detachedHead', { commit: wt.headShort || (wt.head ? wt.head.slice(0, 7) : 'HEAD') })
        : String(wt?.branch || '').trim());
    const rawSubpath = wt?.displaySubpath && wt.displaySubpath !== 'Main'
      ? wt.displaySubpath
      : (wtDirName || wt?.path || (wt?.displaySubpath === 'Main' ? t('wt.mainBadge') : ''));
    const customName = typeof wt?.customName === 'string' && wt.customName.trim()
      ? wt.customName.trim()
      : '';
    const customNameSource = customName ? (wt?.customNameSource === 'auto' ? 'auto' : 'manual') : null;

    // Plan A: Custom alias > Git branch (non-detached) > folder name (for detached HEAD) > fallback
    const defaultPrimary = isBare
      ? t('wt.bareBadge')
      : (wt?.detached
        ? (wtDirName || branchDisplay || localizedDisplayLabel || wt?.path || '')
        : (branchDisplay || wtDirName || localizedDisplayLabel || wt?.path || ''));
    const primaryLabel = customName || defaultPrimary;

    let secondaryText = rawSubpath;
    if (customName) {
      const parts = [];
      if (branchDisplay && branchDisplay !== customName) parts.push(branchDisplay);
      if (rawSubpath && rawSubpath !== customName && rawSubpath !== branchDisplay) parts.push(rawSubpath);
      secondaryText = parts.join(' · ');
    } else if (wt?.detached && wtDirName && branchDisplay) {
      secondaryText = rawSubpath && rawSubpath !== wtDirName
        ? `${branchDisplay} · ${rawSubpath}`
        : branchDisplay;
    }

    const titleTooltip = customName
      ? (customNameSource === 'auto'
        ? t('wt.autoNamedTitle', { name: customName, branch: branchDisplay || wtDirName || wt?.path || '' })
        : t('wt.customNameTitle', { name: customName, branch: branchDisplay || wtDirName || wt?.path || '' }))
      : (branchDisplay
        ? t('wt.branchTitle', { branch: branchDisplay })
        : (wt?.path || primaryLabel));

    return {
      wtDirName,
      branchDisplay,
      customName,
      customNameSource,
      defaultPrimary,
      primaryLabel,
      secondaryText,
      titleTooltip
    };
  }

  function renderWorktreeSubgroup(proj, wt, wtSessions, shortcutCounter, depth = 2, sortSessionsFn = null) {
    const d = clampDepth(depth);
    const wtWrap = buildEl('div', 'agy-sb-worktree-wrap');
    wtWrap.setAttribute('data-worktree-id', wt.worktreeId);
    wtWrap.setAttribute('data-depth', String(d));
    const hasDraft = doesDraftMatchWorktree(draftSession, proj, wt);
    const isExpanded = searchQuery
      ? true
      : (hasDraft && !manualCollapseOverrides.has(`worktree:${wt.worktreeId}`)
        ? true
        : isNodeExpanded('worktree', wt.worktreeId));
    const isMissing = wt.status === 'missing' || wt.prunable;
    const isBare = Boolean(wt.bare);
    const isCurrentWindow = Boolean(
      wt.path && orgState.hostWindowWorkspace && isSameWorkspacePath(wt.path, orgState.hostWindowWorkspace)
    );
    const hasActiveSessionInWt = Boolean(
      hasDraft || (activeSessionId && wtSessions.some((s) => s.cascadeId === activeSessionId))
    );
    wtWrap.setAttribute('data-current-window', isCurrentWindow ? 'true' : 'false');
    wtWrap.setAttribute('data-has-active', hasActiveSessionInWt ? 'true' : 'false');
    const wtDisp = resolveWorktreeRowDisplay(wt);
    const branchDisplay = wtDisp.branchDisplay;

    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(d)}`);
    row.setAttribute('data-node-type', 'worktree');
    row.setAttribute('data-worktree-id', wt.worktreeId);
    row.setAttribute('data-worktree-status', wt.status || 'ready');
    if (branchDisplay) {
      row.setAttribute('data-worktree-branch', branchDisplay);
    }
    if (wtDisp.customName) {
      row.setAttribute('data-worktree-custom-name', wtDisp.customName);
      if (wtDisp.customNameSource) {
        row.setAttribute('data-worktree-name-source', wtDisp.customNameSource);
      }
    }
    row.setAttribute('data-depth', String(d));
    row.setAttribute('data-collapsed', isExpanded ? 'false' : 'true');
    row.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    row.setAttribute('data-active', isCurrentWindow ? 'true' : 'false');
    row.setAttribute('data-menu-open', openMenuKey === `wt:${wt.worktreeId}` ? 'true' : 'false');

    const wtSessionsMap = buildWorktreeSessionsMap();
    const wtRecord = wt.path ? wtSessionsMap.get(normalizePathForCompare(wt.path)) : null;
    const wtRing = resolveWorktreeRingState(wt, wtSessions, wtRecord);
    if (!isExpanded) {
      appendNotificationRing(row, wtRing);
    } else {
      row.setAttribute('data-ring-state', 'idle');
    }

    row.appendChild(buildCaretEl(isExpanded));
    if (!isExpanded) {
      const wtGlyph = buildStateGlyphEl(wtRing.state, wtRing.pendingCount, wtRing.errorSummary);
      if (wtGlyph) row.appendChild(wtGlyph);
      if (wtRing.state === 'needs_approval' && wtRing.pendingCount > 0) {
        const appBadge = buildEl('span', 'agy-sb-approval-badge', String(wtRing.pendingCount));
        appBadge.setAttribute('data-badge', 'approval-count');
        row.appendChild(appBadge);
      }
    }
    row.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_WORKTREE_SVG));
    const wtPrimaryBranch = wtDisp.primaryLabel;
    const wtSubpathText = wtDisp.secondaryText;

    const stack = buildEl('div', 'agy-sb-wt-stack');
    const titleLine = buildEl('div', 'agy-sb-wt-title-line');
    const branchEl = buildEl('span', 'agy-sb-wt-branch', wtPrimaryBranch);
    if (branchDisplay) {
      branchEl.setAttribute('data-role', 'worktree-branch');
      branchEl.setAttribute('data-branch', branchDisplay);
    }
    branchEl.setAttribute('title', wtDisp.titleTooltip);
    titleLine.appendChild(branchEl);

    if (wt.isMain && !wt.bare) {
      const homeIcon = buildIconEl('span', 'agy-sb-wt-home-icon', ICON_HOME_SVG);
      homeIcon.setAttribute('title', t('wt.mainBadge'));
      titleLine.appendChild(homeIcon);
      titleLine.appendChild(buildEl('span', 'agy-sb-tag', t('wt.mainBadge')));
    } else if (wt.origin === 'native') {
      const nativeBadge = buildEl('span', 'agy-sb-wt-native-badge', t('wt.originNativeBadge'));
      nativeBadge.setAttribute('data-badge', 'wt-origin-native');
      nativeBadge.setAttribute('title', t('wt.originNativeTitle'));
      titleLine.appendChild(nativeBadge);
    }
    if (isCurrentWindow) {
      const curBadge = buildEl('span', 'agy-sb-tag', t('wt.currentWindowBadge'));
      curBadge.setAttribute('data-tone', 'accent');
      curBadge.setAttribute('data-badge', 'current-window');
      titleLine.appendChild(curBadge);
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
    const isPreparing = Boolean(wt.preparing || wtRecord?.preparing);
    const preparePercent = Number.isFinite(Number(wt.preparePercent ?? wtRecord?.preparePercent))
      ? Number(wt.preparePercent ?? wtRecord?.preparePercent)
      : null;
    const prepareError = String(wt.prepareError || wtRecord?.prepareError || '').trim();
    if (removingWorktrees.has(wt.worktreeId)) {
      const rmBadge = buildEl('span', 'agy-sb-tag', t('wt.removingBadge'));
      rmBadge.setAttribute('data-tone', 'warn');
      rmBadge.setAttribute('data-badge', 'removing-worktree');
      titleLine.appendChild(rmBadge);
    } else if (isPreparing) {
      const prepLabel = (preparePercent !== null && preparePercent > 0 && preparePercent < 100)
        ? t('wt.preparingBadgePercent', { percent: preparePercent })
        : t('wt.preparingBadge');
      const prepBadge = buildEl('span', 'agy-sb-tag', prepLabel);
      prepBadge.setAttribute('data-tone', 'accent');
      prepBadge.setAttribute('data-badge', 'preparing-worktree');
      prepBadge.setAttribute('title', t('wt.preparingBadgeTitle'));
      titleLine.appendChild(prepBadge);
    } else if (prepareError) {
      const prepErrBadge = buildEl('span', 'agy-sb-tag', t('wt.prepareErrorBadge'));
      prepErrBadge.setAttribute('data-tone', 'danger');
      prepErrBadge.setAttribute('data-badge', 'prepare-error-worktree');
      prepErrBadge.setAttribute('title', prepareError);
      titleLine.appendChild(prepErrBadge);
    } else if (wtRecord?.agentSource === 'external') {
      const extBtn = buildEl('button', 'agy-sb-tag', wtRecord.adapterId || t('bg.externalBadge'));
      extBtn.type = 'button';
      extBtn.setAttribute('data-action', 'open-background-worktree');
      extBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        void openBackgroundWorktree(proj, wt, wtRecord);
      });
      titleLine.appendChild(extBtn);
    } else if (wtRecord?.agentSource === 'antigravity' && wtRecord?.sessionId && !wtSessions.some((s) => s.cascadeId === wtRecord.sessionId)) {
      const cliBtn = buildEl('button', 'agy-sb-tag', t('bg.cliTaskBadge'));
      cliBtn.type = 'button';
      cliBtn.setAttribute('data-action', 'open-background-worktree');
      cliBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        void openBackgroundWorktree(proj, wt, wtRecord);
      });
      titleLine.appendChild(cliBtn);
    }
    stack.appendChild(titleLine);

    if (settings.showWorktreePathHint && wtSubpathText) {
      const subEl = buildEl('span', 'agy-sb-wt-subpath', wtSubpathText);
      subEl.setAttribute('title', wt.path || wtSubpathText);
      stack.appendChild(subEl);
    }
    row.appendChild(stack);

    let wtLatestTime = null;
    if (wtSessions.length > 0) {
      let maxMs = 0;
      for (const s of wtSessions) {
        const ts = getLatestReplyTimestamp(s);
        const ms = parseIsoMs(ts);
        if (ms > maxMs) {
          maxMs = ms;
          wtLatestTime = ts;
        }
      }
    }
    if (!wtLatestTime) {
      wtLatestTime = wt.latestSessionTime || null;
    }
    const wtTimeLabel = formatRelativeTime(wtLatestTime, activeLocale);

    const meta = buildEl('span', 'agy-sb-meta');
    const metaIdle = buildEl('span', 'agy-sb-meta-idle');
    if (wtTimeLabel) {
      const wtTimeEl = buildEl('span', 'agy-sb-wt-time', wtTimeLabel);
      wtTimeEl.setAttribute('data-role', 'worktree-time');
      if (wtLatestTime) {
        wtTimeEl.setAttribute('data-timestamp', String(wtLatestTime));
        wtTimeEl.setAttribute('title', String(wtLatestTime));
      }
      metaIdle.appendChild(wtTimeEl);
    }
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
          nativeProjectId: wt.nativeProjectId || (wt.isMain ? proj.nativeProjectId : null) || null,
          parentNativeProjectId: wt.nativeParentProjectId || proj.nativeProjectId || null,
          nativeEnvironmentId: wt.nativeEnvironmentId || null,
          nativeEnvironmentName: wt.nativeEnvironmentName || null,
          projectName: proj.name || proj.rootPath || proj.id,
          worktreeId: wt.worktreeId,
          worktreePath: wt.path,
          workspaceUri: wt.uri || '',
          branch: branchDisplay,
          isMainWorktree: Boolean(wt.isMain),
          isMissing,
          isBare
        });
      });
      rowActions.appendChild(addBtn);
    }

    if (!wt.isMain && !isBare) {
      const archWtBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_ARCHIVE_SVG);
      archWtBtn.type = 'button';
      archWtBtn.setAttribute('data-action', 'archive-worktree');
      archWtBtn.setAttribute('title', t('action.archiveWorktree'));
      archWtBtn.setAttribute('aria-label', t('action.archiveWorktree'));
      archWtBtn.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        openMenuKey = null;
        void archiveWorktreeAction(proj, wt, true);
      });
      rowActions.appendChild(archWtBtn);
    }

    const wtMenuKey = `wt:${wt.worktreeId}`;
    const menuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    menuBtn.type = 'button';
    menuBtn.setAttribute('data-action', 'worktree-menu');
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', openMenuKey === wtMenuKey ? 'true' : 'false');
    menuBtn.setAttribute('aria-label', t('aria.worktreeActions'));
    menuBtn.setAttribute('title', t('aria.worktreeActions'));
    rowActions.appendChild(menuBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', (e) => {
      if (e?.target && e.target !== row && typeof e.target.closest === 'function' && e.target.closest('.agy-sb-row-actions, button, input, select, textarea')) {
        return;
      }
      dismissOpenMenusInDom();
      if (wtRing.state === 'needs_approval' && !isExpanded) {
        void focusApprovalsOrToast();
        return;
      }
      if (wtRing.state === 'done') {
        dismissedDoneWorktrees.add(wt.worktreeId);
      }
      if (wtRecord?.sessionId && (wtRecord.agentSource === 'external' || (wtRecord.agentSource === 'antigravity' && wtSessions.length === 0))) {
        void openBackgroundWorktree(proj, wt, wtRecord);
        return;
      }
      void toggleCollapse('worktree', wt.worktreeId, { currentExpanded: isExpanded });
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

    const buildWorktreeMenu = () => {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', String(d));
      if (!isBare && !isMissing) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.newSession'),
          iconSvg: ICON_PLUS_SVG,
          action: 'new-worktree-session-menu',
          onClick: () => {
            dismissOpenMenusInDom();
            startDraftSession({
              projectId: proj.id,
              nativeProjectId: wt.nativeProjectId || (wt.isMain ? proj.nativeProjectId : null) || null,
              parentNativeProjectId: wt.nativeParentProjectId || proj.nativeProjectId || null,
              nativeEnvironmentId: wt.nativeEnvironmentId || null,
              nativeEnvironmentName: wt.nativeEnvironmentName || null,
              projectName: proj.name || proj.rootPath || proj.id,
              worktreeId: wt.worktreeId,
              worktreePath: wt.path,
              workspaceUri: wt.uri || '',
              branch: branchDisplay,
              isMainWorktree: Boolean(wt.isMain),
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
            dismissOpenMenusInDom();
            void openWorkspaceWindow(wt.path);
          }
        }));

        if (wt.path) {
          menu.appendChild(buildMenuItemEl({
            label: t('action.revealInFinder'),
            iconSvg: ICON_FINDER_SVG,
            action: 'reveal-worktree-finder',
            onClick: () => {
              dismissOpenMenusInDom();
              void revealInFinder(wt.path);
            }
          }));
        }
      }
      if (!isBare) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.rename'),
          iconSvg: ICON_EDIT_SVG,
          action: 'rename-worktree',
          onClick: () => {
            dismissOpenMenusInDom();
            inlineDialog = {
              kind: 'rename-worktree',
              worktreeId: wt.worktreeId,
              currentName: wtDisp.customName || '',
              hasCustomName: Boolean(wtDisp.customName),
              defaultLabel: wtDisp.defaultPrimary
            };
            render();
          }
        }));
      }
      if (!wt.isMain && !isBare) {
        const isWtPinned = Boolean(wt.pinned || orgState?.pins?.worktrees?.[wt.worktreeId]);
        menu.appendChild(buildMenuItemEl({
          label: isWtPinned ? t('action.unpinWorktree') : t('action.pinWorktree'),
          iconSvg: ICON_PIN_SVG,
          action: 'pin-worktree',
          onClick: async () => {
            dismissOpenMenusInDom();
            await (/** @type {any} */ (ctx.bridge)).post('/org/pin', {
              type: 'worktree',
              id: wt.worktreeId,
              pinned: !isWtPinned
            });
            await refreshBootstrap({ orgOnly: true });
          }
        }));

        menu.appendChild(buildMenuItemEl({
          label: t('action.archiveWorktree'),
          iconSvg: ICON_ARCHIVE_SVG,
          action: 'archive-worktree',
          onClick: () => {
            dismissOpenMenusInDom();
            void archiveWorktreeAction(proj, wt, true);
          }
        }));

        const hasRunning = wtSessions.some((s) => s.isRunning);
        const isRemoving = removingWorktrees.has(wt.worktreeId);
        const removeDisabledTitle = wt.locked
          ? t('error.worktreeLocked')
          : (hasRunning
            ? t('error.worktreeHasRunning')
            : (isPreparing
              ? t('error.worktreePreparing')
              : (isRemoving ? t('wt.removingBadge') : '')));
        menu.appendChild(buildMenuItemEl({
          label: t('action.removeWorktree'),
          iconSvg: ICON_TRASH_SVG,
          action: 'remove-worktree',
          tone: 'danger',
          disabled: Boolean(wt.locked || hasRunning || isPreparing || isRemoving),
          title: removeDisabledTitle,
          onClick: () => {
            dismissOpenMenusInDom();
            void triggerRemoveWorktree(proj.repoRootPath || proj.rootPath, wt, { force: false });
          }
        }));
      }
      if (isMissing) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.pruneWorktrees'),
          iconSvg: ICON_REFRESH_SVG,
          action: 'prune-worktrees',
          onClick: async () => {
            dismissOpenMenusInDom();
            const pruneRes = await (/** @type {any} */ (ctx.bridge)).post('/worktree/mutate', {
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
      return menu;
    };

    menuBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const willOpen = openMenuKey !== wtMenuKey;
      dismissOpenMenusInDom();
      if (willOpen) {
        openFlyoutMenu({
          menuKey: wtMenuKey,
          menuType: 'worktree',
          anchorEl: menuBtn,
          rowEl: row,
          depth: d,
          buildMenu: buildWorktreeMenu
        });
      }
    });

    if (openMenuKey === wtMenuKey) {
      pendingRenderMenuSpec = {
        menuKey: wtMenuKey,
        menuType: 'worktree',
        anchorEl: menuBtn,
        rowEl: row,
        depth: d,
        buildMenu: buildWorktreeMenu
      };
    }

    if (dirtyWorktreeBanner && dirtyWorktreeBanner.worktreeId === wt.worktreeId) {
      const db = buildEl('div', 'agy-sb-wt-dirty-banner');
      db.setAttribute('data-banner', 'worktree-dirty');
      db.appendChild(buildEl('div', 'agy-sb-wt-dirty-title', t('wt.dirtyBannerTitle', {
        uncommitted: dirtyWorktreeBanner.uncommittedCount,
        unpushed: dirtyWorktreeBanner.unpushedCount
      })));
      const dActions = buildEl('div', 'agy-sb-wt-dirty-actions');
      const viewBtn = buildEl('button', 'agy-sb-btn', t('wt.dirtyViewChanges'));
      viewBtn.type = 'button';
      viewBtn.setAttribute('data-action', 'dirty-view-changes');
      viewBtn.addEventListener('click', async () => {
        try {
          if (typeof ctx?.services?.call === 'function') {
            const r = await ctx.services.call('viewer', 'openDiff', [{ rootPath: wt.path }]);
            if (r) return;
          }
        } catch {}
        try {
          const cmdsAny = /** @type {any} */ (ctx?.commands);
          if (typeof cmdsAny?.run === 'function') {
            const r = await cmdsAny.run('viewer.open-diff', [{ rootPath: wt.path }]);
            if (r) return;
          }
        } catch {}
        toastBanner = { tone: 'info', text: t('toast.viewerUnavailable') };
        render();
      });
      const cancelDirtyBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelDirtyBtn.type = 'button';
      cancelDirtyBtn.setAttribute('data-action', 'dirty-cancel');
      cancelDirtyBtn.addEventListener('click', () => {
        dirtyWorktreeBanner = null;
        render();
      });
      const forceBtn = buildEl('button', 'agy-sb-btn agy-sb-btn-danger', t('wt.dirtyForceRemove'));
      forceBtn.type = 'button';
      forceBtn.setAttribute('data-action', 'dirty-force-remove');
      forceBtn.addEventListener('click', () => {
        void triggerRemoveWorktree(dirtyWorktreeBanner.repoRoot, wt, { force: true });
      });
      dActions.appendChild(viewBtn);
      dActions.appendChild(cancelDirtyBtn);
      dActions.appendChild(forceBtn);
      db.appendChild(dActions);
      wtWrap.appendChild(db);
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
    const archState = archivingProjectStates.get(proj.id) || null;
    if (archState) {
      pWrap.setAttribute('data-archiving', archState.targetArchived ? 'archiving' : 'unarchiving');
      pWrap.setAttribute('data-archive-phase', archState.phase || 'fading');
    } else if (recentlyEnteredArchiveKeys.has(`project:${proj.id}`)) {
      pWrap.setAttribute('data-archive-entered', 'true');
    }

    const visibleWorktrees = Array.isArray(proj.worktrees)
      ? proj.worktrees.filter((w) => !w.archived)
      : [];
    const hasDraftInProject = Boolean(
      draftSession && (
        draftSession.projectId === proj.id
        || (draftSession.worktreePath && proj.rootPath && isSameWorkspacePath(draftSession.worktreePath, proj.rootPath))
        || (visibleWorktrees.some((w) => doesDraftMatchWorktree(draftSession, proj, w)))
      )
    );
    const isExpanded = searchQuery
      ? true
      : (hasDraftInProject && !manualCollapseOverrides.has(`project:${proj.id}`)
        ? true
        : isNodeExpanded('project', proj.id));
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
    row.setAttribute('data-collapsed', isExpanded ? 'false' : 'true');
    row.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    row.setAttribute('data-active', isCurrentProject ? 'true' : 'false');
    row.setAttribute('data-pinned', proj.pinned ? 'true' : 'false');
    row.setAttribute('data-archived', proj.archived ? 'true' : 'false');
    row.setAttribute('data-menu-open', openMenuKey === `proj:${proj.id}` ? 'true' : 'false');
    row.setAttribute('draggable', 'true');

    const projContainerId = pinnedSection ? '__pinned_projects__' : (proj.groupId || '__ungrouped__');
    const projZone = pinnedSection || proj.pinned ? 'pinned' : 'normal';
    row.addEventListener('dragstart', (e) => {
      if (e?.target && e.target !== row && typeof e.target.closest === 'function' && e.target.closest('.agy-sb-row-actions, button, input, select, textarea')) {
        e?.preventDefault?.();
        return;
      }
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
    if (archState) {
      const archBadge = buildEl(
        'span',
        'agy-sb-archiving-badge',
        archState.targetArchived ? t('status.archivingProject') : t('status.unarchivingProject')
      );
      archBadge.setAttribute('data-role', 'archiving-status');
      metaIdle.appendChild(archBadge);
    } else {
      if (isCurrentProject) {
        const curBadge = buildEl('span', 'agy-sb-tag', t('wt.currentWindowBadge'));
        curBadge.setAttribute('data-tone', 'accent');
        curBadge.setAttribute('data-badge', 'current-window');
        metaIdle.appendChild(curBadge);
      }
      if (proj.isMultiWorktree && Array.isArray(proj.worktrees)) {
        metaIdle.appendChild(buildEl('span', 'agy-sb-tag', t('wt.countBadge', { count: visibleWorktrees.length })));
      }
      metaIdle.appendChild(buildEl('span', 'agy-sb-count', String(projSessions.length)));
    }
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
        await (/** @type {any} */ (ctx.bridge)).post('/org/pin', {
          type: 'project',
          id: proj.id,
          pinned: !proj.pinned,
          rootPath: proj.rootPath,
          projectName: proj.name
        });
        await refreshBootstrap();
      });
      rowActions.appendChild(pinProjBtn);

      const isMultiWorktreeProj = Boolean(proj.isMultiWorktree && visibleWorktrees.length > 0);
      if (!isMultiWorktreeProj) {
        const addBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_PLUS_SVG);
        addBtn.type = 'button';
        addBtn.setAttribute('data-action', 'new-project-session');
        addBtn.setAttribute('title', t('action.newSession'));
        addBtn.setAttribute('aria-label', t('action.newSession'));
        addBtn.addEventListener('click', (e) => {
          e?.stopPropagation?.();
          const candidateWorktrees = visibleWorktrees.length > 0
            ? visibleWorktrees
            : (Array.isArray(proj.worktrees) ? proj.worktrees : []);
          const firstReadyWt = candidateWorktrees.length > 0
            ? candidateWorktrees.find((w) => w.isMain && !w.bare && w.status !== 'missing')
              || candidateWorktrees.find((w) => !w.bare && w.status !== 'missing')
            : null;
          const isMainTarget = firstReadyWt ? Boolean(firstReadyWt.isMain) : true;
          startDraftSession({
            projectId: proj.id,
            targetScope: 'repo',
            nativeProjectId: firstReadyWt?.nativeProjectId || (isMainTarget ? proj.nativeProjectId : null) || null,
            parentNativeProjectId: firstReadyWt?.nativeParentProjectId || proj.nativeProjectId || null,
            nativeEnvironmentId: firstReadyWt?.nativeEnvironmentId || null,
            nativeEnvironmentName: firstReadyWt?.nativeEnvironmentName || null,
            projectName: proj.name || proj.rootPath || proj.id,
            worktreeId: firstReadyWt?.worktreeId || null,
            worktreePath: firstReadyWt?.path || proj.rootPath || '',
            workspaceUri: firstReadyWt?.uri || proj.uri || '',
            branch: firstReadyWt?.branch || proj.branchName || '',
            isMainWorktree: isMainTarget
          });
        });
        rowActions.appendChild(addBtn);
      }

      if (proj.isGitRepo || proj.isMultiWorktree) {
        const addWtBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_WORKTREE_SVG);
        addWtBtn.type = 'button';
        addWtBtn.setAttribute('data-action', 'quick-new-worktree');
        addWtBtn.setAttribute('title', t('action.newWorktreeAndSession'));
        addWtBtn.setAttribute('aria-label', t('action.newWorktreeAndSession'));
        addWtBtn.addEventListener('click', (e) => {
          e?.stopPropagation?.();
          openNewWorktreeModal({
            projectId: proj.id,
            repoRoot: proj.repoRootPath || proj.rootPath,
            projectName: proj.name || proj.rootPath,
            createAndChat: true
          });
        });
        rowActions.appendChild(addWtBtn);
      }
    }

    const projMenuKey = `proj:${proj.id}`;
    const menuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    menuBtn.type = 'button';
    menuBtn.setAttribute('data-action', 'project-menu');
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', openMenuKey === projMenuKey ? 'true' : 'false');
    menuBtn.setAttribute('aria-label', t('aria.projectActions'));
    menuBtn.setAttribute('title', t('aria.projectActions'));
    rowActions.appendChild(menuBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', (e) => {
      if (e?.target && e.target !== row && typeof e.target.closest === 'function' && e.target.closest('.agy-sb-row-actions, button, input, select, textarea')) {
        return;
      }
      dismissOpenMenusInDom();
      void toggleCollapse('project', proj.id, { currentExpanded: isExpanded });
    });
    pWrap.appendChild(row);

    const buildProjectMenu = () => {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', String(d));

      // Top 4 core items strictly matching native project menu (图2)
      menu.appendChild(buildMenuItemEl({
        label: t('action.copyProjectName'),
        iconSvg: ICON_COPY_SVG,
        action: 'copy-project-name',
        onClick: () => {
          dismissOpenMenusInDom();
          void copyProjectName(proj);
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.projectConfig'),
        iconSvg: ICON_CONFIG_SVG,
        action: 'project-config',
        onClick: () => {
          dismissOpenMenusInDom();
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
          dismissOpenMenusInDom();
          if (proj.rootPath) void revealInFinder(proj.rootPath);
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.deleteProject'),
        iconSvg: ICON_TRASH_SVG,
        action: 'delete-project',
        tone: 'danger',
        onClick: () => {
          dismissOpenMenusInDom();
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

      // Enhanced organizer capabilities
      if (proj.rootPath) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.newWorktreeAndSession'),
          iconSvg: ICON_WORKTREE_SVG,
          action: 'new-worktree',
          onClick: () => {
            dismissOpenMenusInDom();
            openNewWorktreeModal({
              projectId: proj.id,
              repoRoot: proj.repoRootPath || proj.rootPath,
              projectName: proj.name || proj.rootPath,
              createAndChat: true
            });
          }
        }));
      }

      menu.appendChild(buildMenuItemEl({
        label: proj.pinned ? t('action.unpinProject') : t('action.pinProject'),
        iconSvg: ICON_PIN_SVG,
        action: 'pin-project',
        onClick: async () => {
          dismissOpenMenusInDom();
          await (/** @type {any} */ (ctx.bridge)).post('/org/pin', {
            type: 'project',
            id: proj.id,
            pinned: !proj.pinned,
            rootPath: proj.rootPath,
            projectName: proj.name
          });
          await refreshBootstrap();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: proj.archived ? t('action.unarchiveProject') : t('action.archiveProject'),
        iconSvg: ICON_ARCHIVE_SVG,
        action: proj.archived ? 'unarchive-project' : 'archive-project',
        onClick: async () => {
          dismissOpenMenusInDom();
          await archiveProjectAction(proj, !proj.archived);
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.customizeIcon'),
        iconSvg: ICON_PALETTE_SVG,
        action: 'customize-project-icon',
        onClick: () => {
          dismissOpenMenusInDom();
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

      if (proj.rootPath) {
        menu.appendChild(buildMenuItemEl({
          label: t('action.openProjectWindow'),
          iconSvg: ICON_WINDOW_SVG,
          action: 'open-project-window',
          onClick: () => {
            dismissOpenMenusInDom();
            void openWorkspaceWindow(proj.rootPath);
          }
        }));
      }

      const moveGroupItems = [
        {
          label: `${!proj.groupId ? '✓ ' : ''}${t('section.ungrouped')}`,
          action: 'move-project-to-ungrouped',
          onClick: () => {
            dismissOpenMenusInDom();
            void moveProjectToGroup(proj, null);
          }
        },
        ...orgState.groups.map((g) => ({
          label: `${proj.groupId === g.id ? '✓ ' : ''}${g.name}`,
          action: 'move-project-to-group',
          onClick: () => {
            dismissOpenMenusInDom();
            void moveProjectToGroup(proj, g.id);
          }
        }))
      ];
      menu.appendChild(buildSubmenuEl({
        label: t('action.moveToGroup'),
        iconSvg: ICON_MOVE_FOLDER_SVG,
        submenuKey: `${projMenuKey}:move-group`,
        action: 'project-move-group-submenu',
        items: moveGroupItems
      }));

      return menu;
    };

    menuBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const willOpen = openMenuKey !== projMenuKey;
      dismissOpenMenusInDom();
      if (willOpen) {
        openFlyoutMenu({
          menuKey: projMenuKey,
          menuType: 'project',
          anchorEl: menuBtn,
          rowEl: row,
          depth: d,
          buildMenu: buildProjectMenu
        });
      }
    });

    if (openMenuKey === projMenuKey) {
      pendingRenderMenuSpec = {
        menuKey: projMenuKey,
        menuType: 'project',
        anchorEl: menuBtn,
        rowEl: row,
        depth: d,
        buildMenu: buildProjectMenu
      };
    }

    if (isExpanded) {
      const flatDraft = doesDraftMatchFlatProject(draftSession, proj) ? draftSession : null;
      if (proj.isMultiWorktree && visibleWorktrees.length > 0) {
        const wtSessionsMap = buildWorktreeSessionsMap();
        let orderedWts = sortWorktreesForView(visibleWorktrees, projSessions, {
          hostWindowWorkspace: orgState.hostWindowWorkspace || '',
          worktreeSessionsMap: wtSessionsMap,
          pinnedWorktrees: orgState?.pins?.worktrees || null
        });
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

  function renderGroupNode(group, allProjects, sessionsByProj, shortcutCounter, sortProjectsFn = null, sortSessionsFn = null, groupDirectSessions = []) {
    const gWrap = buildEl('div', 'agy-sb-group-wrap');
    gWrap.setAttribute('data-group-id', group.id);
    const groupProjects = allProjects.filter((p) => p.groupId === group.id);
    const groupDraft = (draftSession && !draftSession.projectId && draftSession.groupId === group.id)
      ? draftSession
      : null;
    const hasDraftInGroup = Boolean(groupDraft || (draftSession?.projectId && groupProjects.some((p) => p.id === draftSession.projectId)));
    const isExpanded = searchQuery
      ? true
      : (hasDraftInGroup && !manualCollapseOverrides.has(`group:${group.id}`)
        ? true
        : isNodeExpanded('group', group.id));

    const projectSorter = sortProjectsFn || ((list, orderIds) => sortByOrderIds(list, orderIds, (p) => p.id));
    const normalProjects = projectSorter(
      groupProjects.filter((p) => !p.pinned),
      orgState.projectOrder?.[group.id]?.normal || []
    );

    const row = buildEl('div', `agy-sb-row ${indentClassForDepth(0)}`);
    row.setAttribute('data-node-type', 'group');
    row.setAttribute('data-group-id', group.id);
    row.setAttribute('data-depth', '0');
    row.setAttribute('data-collapsed', isExpanded ? 'false' : 'true');
    row.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    row.setAttribute('data-menu-open', openMenuKey === `group:${group.id}` ? 'true' : 'false');
    row.setAttribute('draggable', 'true');

    row.addEventListener('dragstart', (e) => {
      if (e?.target && e.target !== row && typeof e.target.closest === 'function' && e.target.closest('.agy-sb-row-actions, button, input, select, textarea')) {
        e?.preventDefault?.();
        return;
      }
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
    const addGroupSessionBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_PLUS_SVG);
    addGroupSessionBtn.type = 'button';
    addGroupSessionBtn.setAttribute('data-action', 'new-group-session');
    addGroupSessionBtn.setAttribute('title', t('action.newGroupSession'));
    addGroupSessionBtn.setAttribute('aria-label', t('action.newGroupSession'));
    addGroupSessionBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      startDraftSession({
        groupId: group.id,
        groupName: group.name,
        targetScope: 'group',
        projectName: group.name
      });
    });
    rowActions.appendChild(addGroupSessionBtn);

    const groupMenuKey = `group:${group.id}`;
    const menuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
    menuBtn.type = 'button';
    menuBtn.setAttribute('data-action', 'group-menu');
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', openMenuKey === groupMenuKey ? 'true' : 'false');
    menuBtn.setAttribute('aria-label', t('aria.groupActions'));
    menuBtn.setAttribute('title', t('aria.groupActions'));
    rowActions.appendChild(menuBtn);
    meta.appendChild(rowActions);
    row.appendChild(meta);

    row.addEventListener('click', (e) => {
      if (e?.target && e.target !== row && typeof e.target.closest === 'function' && e.target.closest('.agy-sb-row-actions, button, input, select, textarea')) {
        return;
      }
      dismissOpenMenusInDom();
      void toggleCollapse('group', group.id, { currentExpanded: isExpanded });
    });
    gWrap.appendChild(row);

    const buildGroupMenu = () => {
      const menu = buildEl('div', 'agy-sb-menu');
      menu.setAttribute('data-depth', '0');

      menu.appendChild(buildMenuItemEl({
        label: t('action.customizeIcon'),
        iconSvg: ICON_PALETTE_SVG,
        action: 'customize-group-icon',
        onClick: () => {
          dismissOpenMenusInDom();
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
          dismissOpenMenusInDom();
          await (/** @type {any} */ (ctx.bridge)).post('/org/pin', { type: 'group', id: group.id, pinned: !group.pinned });
          await refreshBootstrap();
        }
      }));

      menu.appendChild(buildMenuItemEl({
        label: t('action.rename'),
        iconSvg: ICON_EDIT_SVG,
        action: 'rename-group',
        onClick: () => {
          dismissOpenMenusInDom();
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
          dismissOpenMenusInDom();
          void requestDeleteGroup(group, groupProjects);
        }
      }));

      return menu;
    };

    menuBtn.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      const willOpen = openMenuKey !== groupMenuKey;
      dismissOpenMenusInDom();
      if (willOpen) {
        openFlyoutMenu({
          menuKey: groupMenuKey,
          menuType: 'group',
          anchorEl: menuBtn,
          rowEl: row,
          depth: 0,
          buildMenu: buildGroupMenu
        });
      }
    });

    if (openMenuKey === groupMenuKey) {
      pendingRenderMenuSpec = {
        menuKey: groupMenuKey,
        menuType: 'group',
        anchorEl: menuBtn,
        rowEl: row,
        depth: 0,
        buildMenu: buildGroupMenu
      };
    }

    if (isExpanded) {
      if (groupDirectSessions.length > 0 || groupDraft) {
        const directList = renderSessionList(
          groupDirectSessions,
          `group:${group.id}`,
          1,
          shortcutCounter,
          sortSessionsFn,
          groupDraft
        );
        directList.setAttribute('data-group-sessions', group.id);
        gWrap.appendChild(directList);
      }
      if (groupProjects.length === 0 && groupDirectSessions.length === 0 && !groupDraft) {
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

    if (inlineDialog.kind === 'rename-session') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.renameSessionTitle')));
      const input = buildEl('input', 'agy-sb-search');
      input.type = 'text';
      input.setAttribute('data-field', 'session-title');
      input.value = inlineDialog.currentTitle || '';
      input.placeholder = t('dialog.renameSessionPlaceholder');
      input.addEventListener('input', (e) => {
        if (inlineDialog) inlineDialog.currentTitle = String(e?.target?.value ?? input.value ?? '');
      });
      const commit = () => {
        void renameSession(inlineDialog.cascadeId, input.value);
      };
      input.addEventListener('keydown', (e) => {
        if (e?.key === 'Enter') commit();
        if (e?.key === 'Escape') { inlineDialog = null; render(); }
      });
      box.appendChild(input);
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-rename-session');
      okBtn.addEventListener('click', commit);
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
      actions.appendChild(okBtn);
      actions.appendChild(cancelBtn);
      box.appendChild(actions);
      return box;
    }

    if (inlineDialog.kind === 'rename-group') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.renameGroupTitle')));
      const input = buildEl('input', 'agy-sb-search');
      input.type = 'text';
      input.value = inlineDialog.currentName || '';
      input.placeholder = t('dialog.renameGroupPlaceholder');
      input.addEventListener('input', (e) => {
        if (inlineDialog) inlineDialog.currentName = String(e?.target?.value ?? input.value ?? '');
      });
      const commit = () => {
        void renameGroup(inlineDialog.groupId, input.value);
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

    if (inlineDialog.kind === 'rename-worktree') {
      box.appendChild(buildEl('div', 'agy-sb-dialog-title', t('dialog.renameWorktreeTitle')));
      const input = buildEl('input', 'agy-sb-search');
      input.type = 'text';
      input.setAttribute('data-field', 'worktree-rename-input');
      input.value = inlineDialog.currentName || '';
      input.placeholder = inlineDialog.defaultLabel
        ? `${t('dialog.renameWorktreePlaceholder')} (${inlineDialog.defaultLabel})`
        : t('dialog.renameWorktreePlaceholder');
      input.addEventListener('input', (e) => {
        if (inlineDialog) inlineDialog.currentName = String(e?.target?.value ?? input.value ?? '');
      });
      const commit = () => {
        void renameWorktree(inlineDialog.worktreeId, input.value);
      };
      input.addEventListener('keydown', (e) => {
        if (e?.key === 'Enter') commit();
        if (e?.key === 'Escape') { inlineDialog = null; render(); }
      });
      box.appendChild(input);
      const actions = buildEl('div', 'agy-sb-banner-actions');
      const okBtn = buildEl('button', 'agy-sb-btn', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-rename-worktree');
      okBtn.addEventListener('click', commit);
      actions.appendChild(okBtn);
      if (inlineDialog.hasCustomName) {
        const resetBtn = buildEl('button', 'agy-sb-btn', t('dialog.renameWorktreeReset'));
        resetBtn.type = 'button';
        resetBtn.setAttribute('data-action', 'reset-worktree-name');
        resetBtn.addEventListener('click', () => {
          void renameWorktree(inlineDialog.worktreeId, '');
        });
        actions.appendChild(resetBtn);
      }
      const cancelBtn = buildEl('button', 'agy-sb-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => { inlineDialog = null; render(); });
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
        const res = await (/** @type {any} */ (ctx.bridge)).post('/worktree/mutate', {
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

  function clearModalJobPoll() {
    if (modalJobPollTimer) {
      clearInterval(modalJobPollTimer);
      modalJobPollTimer = null;
    }
  }

  function isRemoteJobRunning() {
    return Boolean(activeModal?.kind === 'new-project' && activeModal.activeJob?.status === 'running');
  }

  function getDefaultWorktreeRootForModal() {
    return String(
      activeModal?.preflight?.defaultWorktreeRoot
      || orgState.defaultWorktreeRoot
      || orgState.defaultSessionPath
      || ''
    ).trim();
  }

  function formatRemoteJobStep(step) {
    switch (step) {
      case 'validating': return t('dialog.remoteStepValidating');
      case 'cloning': return t('dialog.remoteStepCloning');
      case 'pulling': return t('dialog.remoteStepPulling');
      case 'registering': return t('dialog.remoteStepRegistering');
      default: return t('dialog.remoteJobRunning');
    }
  }

  function formatRemoteError(errorCode, rawMessage) {
    const base = translateError(errorCode, 'error.remoteProvisionFailed');
    const detail = String(rawMessage || '').trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0] || '';
    if (detail && detail !== errorCode && !base.includes(detail)) {
      return `${base} (${detail.slice(0, 140)})`;
    }
    return base;
  }

  function closeModal({ force = false } = {}) {
    if (!force && (isRemoteJobRunning() || activeModal?.submitting)) return false;
    clearModalJobPoll();
    activeModal = null;
    modalSubmitHandler = null;
    if (modalHostEl) {
      try { modalHostEl.remove?.(); } catch {}
    }
    modalHostEl = null;
    modalShadowRoot = null;
    return true;
  }

  function ensureModalHost() {
    if (!doc) return null;
    if (openMenuKey) dismissOpenMenusInDom();
    if (!modalHostEl || (!modalHostEl.parentNode && !modalHostEl.parentElement)) {
      const existing = doc.getElementById?.('agy-sidebar-modal-root');
      if (existing) {
        try { existing.remove?.(); } catch {}
      }
      const host = doc.createElement('div');
      host.id = 'agy-sidebar-modal-root';
      host.setAttribute('role', 'dialog');
      host.setAttribute('aria-modal', 'true');
      const mountParent = doc.body || doc.documentElement || sidebarRootEl;
      if (!mountParent) return null;
      mountParent.appendChild(host);
      const sr = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
      const styleEl = doc.createElement('style');
      styleEl.textContent = MODAL_SHADOW_CSS;
      sr.appendChild(styleEl);
      modalHostEl = host;
      modalShadowRoot = sr;
    }
    if (activeModal?.kind) {
      modalHostEl.setAttribute('data-agy-sidebar-modal', activeModal.kind);
    }
    return modalShadowRoot;
  }

  function focusModalInput(el) {
    if (!el || typeof el.focus !== 'function') return;
    try { el.focus(); } catch {}
    void Promise.resolve().then(() => {
      if (disposed || !activeModal || !modalShadowRoot) return;
      if (el.isConnected === false) return;
      try { el.focus(); } catch {}
    });
  }

  function attachModalKeyboardIsolation(dialogEl) {
    if (!dialogEl?.addEventListener) return;
    const stopPropagationOnly = (e) => {
      if (!e) return;
      e.stopPropagation?.();
    };
    dialogEl.addEventListener('keydown', (e) => {
      if (!e) return;
      e.stopPropagation?.();
      if (e._agyModalHandled) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e._agyModalHandled = true;
        e.preventDefault?.();
        closeModal();
        return;
      }
      if (e.key === 'Enter') {
        const tag = String(e.target?.tagName || '').toLowerCase();
        const type = String(e.target?.type || '').toLowerCase();
        if (tag === 'input' && type !== 'checkbox' && type !== 'radio') {
          e._agyModalHandled = true;
          e.preventDefault?.();
          if (typeof modalSubmitHandler === 'function') {
            void modalSubmitHandler();
          }
        }
      }
    });
    dialogEl.addEventListener('keyup', stopPropagationOnly);
    dialogEl.addEventListener('keypress', stopPropagationOnly);
  }

  function bindModalInputKeys(inputEl) {
    if (!inputEl?.addEventListener) return;
    const stopProp = (e) => {
      if (!e) return;
      e.stopPropagation?.();
    };
    inputEl.addEventListener('keydown', (e) => {
      if (!e) return;
      e.stopPropagation?.();
      if (e._agyModalHandled) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e._agyModalHandled = true;
        e.preventDefault?.();
        closeModal();
        return;
      }
      if (e.key === 'Enter') {
        e._agyModalHandled = true;
        e.preventDefault?.();
        if (typeof modalSubmitHandler === 'function') {
          void modalSubmitHandler();
        }
      }
    });
    inputEl.addEventListener('keyup', stopProp);
    inputEl.addEventListener('keypress', stopProp);
  }

  async function loadLocalBrowse(dirPath = '', { fallbackToAncestor = true } = {}) {
    if (!activeModal || activeModal.kind !== 'new-project') return;
    const modalRef = activeModal;
    const targetPath = String(dirPath || '').trim();
    const seq = (modalRef.local.browseSeq || 0) + 1;
    modalRef.local.browseSeq = seq;
    modalRef.local.browsePath = targetPath || modalRef.local.browsePath || '';
    modalRef.local.browseLoading = true;
    modalRef.local.browseError = '';
    renderModal();
    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/project/local/browse', {
        dirPath: targetPath,
        showHidden: Boolean(modalRef.local.showHidden),
        fallbackToAncestor: Boolean(fallbackToAncestor)
      });
      if (activeModal !== modalRef || modalRef.local.browseSeq !== seq) return;
      modalRef.local.browseLoading = false;
      if (res?.ok) {
        modalRef.local.browseData = res;
        modalRef.local.browsePath = res.resolvedPath || targetPath;
        modalRef.local.browseError = '';
      } else {
        modalRef.local.browseError = translateError(res?.error, 'error.invalidPath');
      }
      renderModal();
    } catch (err) {
      if (activeModal !== modalRef || modalRef.local.browseSeq !== seq) return;
      modalRef.local.browseLoading = false;
      modalRef.local.browseError = formatRemoteError('INVALID_PATH', err?.message);
      renderModal();
    }
  }

  async function triggerLocalFolderPicker() {
    if (!activeModal || activeModal.kind !== 'new-project') return;
    const modalRef = activeModal;
    if (modalRef.submitting || modalRef.local.pickingDir) return;
    modalRef.local.pickingDir = true;
    modalRef.errorText = '';
    renderModal();
    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/project/local/pick-dir', {
        defaultPath: modalRef.local.rootPath || modalRef.local.browsePath || '',
        title: t('dialog.localPickerPrompt')
      });
      if (activeModal !== modalRef) return;
      modalRef.local.pickingDir = false;
      if (res?.ok) {
        if (!res.cancelled && res.path) {
          modalRef.local.rootPath = String(res.path);
          modalRef.errorText = '';
          if (modalRef.local.browserOpen) {
            void loadLocalBrowse(modalRef.local.rootPath, { fallbackToAncestor: true });
            return;
          }
        }
        renderModal();
        return;
      }
      if (res?.error === 'FORBIDDEN_SYSTEM_ROOT') {
        modalRef.errorText = translateError(res.error, 'error.invalidPath');
        renderModal();
        return;
      }
      modalRef.local.browserOpen = true;
      modalRef.local.browseError = t('error.pickDirFallback');
      void loadLocalBrowse(modalRef.local.rootPath || '', { fallbackToAncestor: true });
    } catch {
      if (activeModal !== modalRef) return;
      modalRef.local.pickingDir = false;
      modalRef.local.browserOpen = true;
      modalRef.local.browseError = t('error.pickDirFallback');
      void loadLocalBrowse(modalRef.local.rootPath || '', { fallbackToAncestor: true });
    }
  }

  async function loadGdriveBrowse(dirPath) {
    if (!activeModal || activeModal.kind !== 'new-project') return;
    const targetPath = String(dirPath || '').trim();
    if (!targetPath) return;
    const modalRef = activeModal;
    modalRef.gdrive.browsePath = targetPath;
    modalRef.gdrive.browseLoading = true;
    renderModal();
    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/project/remote/browse', { dirPath: targetPath });
      if (activeModal !== modalRef) return;
      modalRef.gdrive.browseLoading = false;
      if (res?.ok) {
        modalRef.gdrive.browseData = res;
        modalRef.gdrive.browsePath = res.resolvedPath || targetPath;
      } else {
        modalRef.errorText = formatRemoteError(res?.error, res?.message);
      }
      renderModal();
    } catch (err) {
      if (activeModal !== modalRef) return;
      modalRef.gdrive.browseLoading = false;
      modalRef.errorText = formatRemoteError('GDRIVE_PULL_FAILED', err?.message);
      renderModal();
    }
  }

  async function loadRemotePreflight(provider = 'all') {
    if (!activeModal || activeModal.kind !== 'new-project') return;
    const modalRef = activeModal;
    modalRef.preflightLoading = true;
    renderModal();
    try {
      const res = await (/** @type {any} */ (ctx.bridge)).post('/project/remote/preflight', { provider });
      if (activeModal !== modalRef) return;
      modalRef.preflightLoading = false;
      if (res?.ok) {
        modalRef.preflight = {
          defaultWorktreeRoot: res.defaultWorktreeRoot || modalRef.preflight?.defaultWorktreeRoot || orgState.defaultWorktreeRoot || '',
          github: res.github ?? modalRef.preflight?.github ?? null,
          gdrive: res.gdrive ?? modalRef.preflight?.gdrive ?? null
        };
        if (res.gdrive?.mounts?.length && !modalRef.gdrive.mountPath) {
          const firstMount = res.gdrive.mounts.find((m) => m.responsive) || res.gdrive.mounts[0];
          if (firstMount) {
            modalRef.gdrive.mountPath = firstMount.myDrivePath;
            modalRef.gdrive.sourcePath = firstMount.myDrivePath;
            modalRef.gdrive.browsePath = firstMount.myDrivePath;
            void loadGdriveBrowse(firstMount.myDrivePath);
          }
        }
        if (res.gdrive?.tier === 'cli') {
          if (res.gdrive.rclone?.driveRemotes?.length) {
            modalRef.gdrive.cliTool = 'rclone';
            if (!modalRef.gdrive.remoteName) modalRef.gdrive.remoteName = res.gdrive.rclone.driveRemotes[0];
          } else if (res.gdrive.gdriveCli?.authenticated) {
            modalRef.gdrive.cliTool = 'gdrive';
          }
        }
        if (res.github?.ghAuthenticated && !modalRef.github.reposLoading && modalRef.github.repos.length === 0) {
          modalRef.github.reposLoading = true;
          void (/** @type {any} */ (ctx.bridge)).post('/project/remote/github-repos', { limit: 30 })
            .then((repoRes) => {
              if (activeModal !== modalRef) return;
              modalRef.github.reposLoading = false;
              if (repoRes?.ok && Array.isArray(repoRes.repos)) {
                modalRef.github.repos = repoRes.repos;
              }
              renderModal();
            })
            .catch(() => {
              if (activeModal !== modalRef) return;
              modalRef.github.reposLoading = false;
              renderModal();
            });
        }
      } else {
        modalRef.errorText = formatRemoteError(res?.error, res?.message);
      }
      renderModal({ autoFocus: true });
    } catch (err) {
      if (activeModal !== modalRef) return;
      modalRef.preflightLoading = false;
      modalRef.errorText = formatRemoteError('PROVISION_ERROR', err?.message);
      renderModal();
    }
  }

  function applyRemoteJobUpdate(job) {
    if (!job || !activeModal || activeModal.kind !== 'new-project') return;
    if (!activeModal.activeJob || activeModal.activeJob.jobId !== job.jobId) return;
    activeModal.activeJob = job;
    if (job.status === 'succeeded') {
      clearModalJobPoll();
      activeModal.cancellingJob = false;
      closeModal({ force: true });
      void refreshBootstrap({ refreshWorktrees: true });
      return;
    }
    if (job.status === 'failed') {
      clearModalJobPoll();
      activeModal.cancellingJob = false;
      activeModal.errorText = formatRemoteError(job.error, job.message);
      renderModal();
      return;
    }
    if (job.status === 'cancelled') {
      clearModalJobPoll();
      activeModal.cancellingJob = false;
      activeModal.errorText = t('error.jobCancelled');
      renderModal();
      return;
    }
    renderModal();
  }

  function startModalJobPoll(jobId) {
    clearModalJobPoll();
    modalJobPollTimer = setInterval(() => {
      if (disposed || !activeModal || activeModal.kind !== 'new-project' || activeModal.activeJob?.jobId !== jobId) {
        clearModalJobPoll();
        return;
      }
      if (activeModal.activeJob?.status !== 'running') {
        clearModalJobPoll();
        return;
      }
      void (/** @type {any} */ (ctx.bridge)).post('/project/remote/job', { jobId })
        .then((res) => {
          if (res?.ok && res.job) applyRemoteJobUpdate(res.job);
        })
        .catch(() => {});
    }, 500);
    modalJobPollTimer.unref?.();
  }

  function openNewGroupModal() {
    openMenuKey = null;
    if (showShortcutBadges) {
      showShortcutBadges = false;
      render();
    }
    activeModal = {
      kind: 'new-group',
      name: '',
      icon: null,
      submitting: false,
      errorText: ''
    };
    renderModal({ autoFocus: true });
  }

  function openNewWorktreeModal({ projectId = null, repoRoot = '', projectName = '', createAndChat = true } = {}) {
    openMenuKey = null;
    openSubmenuKey = null;
    inlineDialog = null;
    if (showShortcutBadges) {
      showShortcutBadges = false;
    }
    render();
    activeModal = {
      kind: 'new-worktree',
      projectId,
      repoRoot: String(repoRoot || ''),
      projectName: String(projectName || ''),
      branch: '',
      path: '',
      startPoint: '',
      useDefaultPath: false,
      pathEditedManually: false,
      createAndChat: createAndChat !== false,
      showAdvanced: false,
      branchAlreadyExists: false,
      submitting: false,
      errorText: ''
    };
    renderModal({ autoFocus: true });
  }

  function openNewProjectModal(initialTab = 'local') {
    openMenuKey = null;
    if (showShortcutBadges) {
      showShortcutBadges = false;
      render();
    }
    activeModal = {
      kind: 'new-project',
      tab: initialTab === 'github' || initialTab === 'gdrive' ? initialTab : 'local',
      groupId: '',
      submitting: false,
      errorText: '',
      local: {
        name: '',
        rootPath: '',
        createDir: false,
        pickingDir: false,
        browserOpen: false,
        browsePath: '',
        browseData: null,
        browseLoading: false,
        browseError: '',
        browseSeq: 0,
        showHidden: false
      },
      github: {
        repoSpec: '',
        branch: '',
        dirName: '',
        dirNameEdited: false,
        projectName: '',
        projectNameEdited: false,
        repos: [],
        reposLoading: false
      },
      gdrive: {
        mountPath: '',
        sourcePath: '',
        browsePath: '',
        browseData: null,
        browseLoading: false,
        cliTool: 'rclone',
        remoteName: '',
        folderIdOrPath: '',
        dirName: '',
        dirNameEdited: false,
        projectName: '',
        projectNameEdited: false
      },
      preflight: null,
      preflightLoading: false,
      activeJob: null,
      cancellingJob: false
    };
    renderModal({ autoFocus: true });
    if (activeModal.tab === 'github' || activeModal.tab === 'gdrive') {
      void loadRemotePreflight(activeModal.tab);
    }
  }

  function renderModal({ autoFocus = false } = {}) {
    if (disposed || !activeModal) {
      closeModal({ force: true });
      return;
    }
    const sr = ensureModalHost();
    if (!sr) return;

    // Preserve the <style> node and replace backdrop content cleanly
    const existingBackdrop = sr.querySelector?.('.agy-sb-modal-backdrop');
    if (existingBackdrop) {
      try { existingBackdrop.remove?.(); } catch {}
    }

    const modal = activeModal;
    const jobRunning = isRemoteJobRunning();
    modalSubmitHandler = null;

    const backdrop = buildEl('div', 'agy-sb-modal-backdrop');
    backdrop.setAttribute('data-role', 'modal-backdrop');
    backdrop.addEventListener('click', (e) => {
      if (e?.target === backdrop && !jobRunning && !modal.submitting) {
        closeModal();
      }
    });

    const dialog = buildEl('div', 'agy-sb-modal-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-dialog', modal.kind);
    attachModalKeyboardIsolation(dialog);

    const header = buildEl('div', 'agy-sb-modal-header');
    const titleWrap = buildEl('div', 'agy-sb-modal-title-wrap');
    const titleText = modal.kind === 'new-group'
      ? t('dialog.newGroupTitle')
      : (modal.kind === 'new-worktree'
        ? t('dialog.newWorktreeTitle', { project: modal.projectName || '' })
        : t('dialog.newProjectTitle'));
    const descText = modal.kind === 'new-group'
      ? t('dialog.newGroupDesc')
      : (modal.kind === 'new-worktree'
        ? t('dialog.newWorktreeDesc')
        : t('dialog.newProjectDesc'));
    const titleEl = buildEl('h3', 'agy-sb-modal-title', titleText);
    const descEl = buildEl('p', 'agy-sb-modal-desc', descText);
    titleWrap.appendChild(titleEl);
    titleWrap.appendChild(descEl);
    header.appendChild(titleWrap);

    const closeBtn = buildIconEl('button', 'agy-sb-modal-close', ICON_CLOSE_SVG);
    closeBtn.type = 'button';
    closeBtn.disabled = jobRunning || modal.submitting;
    closeBtn.setAttribute('aria-label', t('action.close'));
    closeBtn.setAttribute('data-action', 'close-modal');
    closeBtn.addEventListener('click', () => closeModal());
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    let primaryFocusInput = null;

    if (modal.kind === 'new-group') {
      const body = buildEl('div', 'agy-sb-modal-body');

      const nameField = buildEl('div', 'agy-sb-modal-field');
      nameField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.newGroupTitle')));
      const nameInput = buildEl('input', 'agy-sb-modal-input');
      nameInput.type = 'text';
      nameInput.value = String(modal.name || '');
      nameInput.placeholder = t('dialog.newGroupPlaceholder');
      nameInput.disabled = modal.submitting;
      nameInput.setAttribute('data-field', 'group-name');
      nameInput.addEventListener('input', (e) => {
        modal.name = String(e?.target?.value ?? nameInput.value ?? '');
        if (modal.errorText) {
          modal.errorText = '';
          errEl.textContent = '';
          errEl.hidden = true;
        }
      });
      bindModalInputKeys(nameInput);
      nameField.appendChild(nameInput);
      body.appendChild(nameField);
      primaryFocusInput = nameInput;

      body.appendChild(renderIconPickerSection({
        currentIcon: modal.icon || null,
        testPrefix: 'new-group-icon',
        onSelect: (nextIcon) => {
          modal.icon = nextIcon;
          renderModal({ autoFocus: false });
        },
        onClear: () => {
          modal.icon = null;
          renderModal({ autoFocus: false });
        }
      }));

      const errEl = buildEl('div', 'agy-sb-field-error', modal.errorText || '');
      errEl.setAttribute('role', 'alert');
      if (!modal.errorText) errEl.hidden = true;
      body.appendChild(errEl);
      dialog.appendChild(body);

      const submitNewGroup = async () => {
        if (modal.submitting) return;
        const clean = String(nameInput.value ?? modal.name ?? '').trim();
        modal.name = clean;
        if (!clean || clean.length > 64) {
          const msg = t('error.invalidGroupName');
          modal.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
          focusModalInput(nameInput);
          return;
        }
        modal.submitting = true;
        okBtn.disabled = true;
        const payload = { action: 'upsert', name: clean };
        if (modal.icon !== undefined && modal.icon !== null) payload.icon = modal.icon;
        try {
          const res = await (/** @type {any} */ (ctx.bridge)).post('/org/group', payload);
          if (res?.ok) {
            closeModal({ force: true });
            await refreshBootstrap();
          } else {
            modal.submitting = false;
            okBtn.disabled = false;
            const msg = translateError(res?.error, 'error.createGroupFailed');
            modal.errorText = msg;
            errEl.textContent = msg;
            errEl.hidden = false;
          }
        } catch (err) {
          modal.submitting = false;
          okBtn.disabled = false;
          const msg = formatRemoteError('CREATE_GROUP_FAILED', err?.message);
          modal.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
        }
      };
      modalSubmitHandler = submitNewGroup;

      const footer = buildEl('div', 'agy-sb-modal-footer');
      const cancelBtn = buildEl('button', 'agy-sb-modal-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.disabled = modal.submitting;
      cancelBtn.setAttribute('data-action', 'cancel-modal');
      cancelBtn.addEventListener('click', () => closeModal());
      const okBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-primary', t('action.confirm'));
      okBtn.type = 'button';
      okBtn.disabled = modal.submitting;
      okBtn.setAttribute('data-action', 'confirm-new-group');
      okBtn.addEventListener('click', () => void submitNewGroup());
      footer.appendChild(cancelBtn);
      footer.appendChild(okBtn);
      dialog.appendChild(footer);
    } else if (modal.kind === 'new-worktree') {
      const body = buildEl('div', 'agy-sb-modal-body');
      const configuredBase = String(settings.worktreeBasePath || '').trim();
      let useDefaultPath = Boolean(modal.useDefaultPath);
      let pathEditedManually = Boolean(modal.pathEditedManually);
      let createAndChat = modal.createAndChat !== false;
      let showAdvanced = Boolean(modal.showAdvanced);

      const branchField = buildEl('div', 'agy-sb-modal-field');
      branchField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.worktreeBranchLabel')));
      const branchInput = buildEl('input', 'agy-sb-modal-input');
      branchInput.type = 'text';
      branchInput.setAttribute('data-field', 'worktree-branch');
      branchInput.placeholder = t('dialog.worktreeBranchPlaceholder');
      branchInput.value = String(modal.branch || '');
      branchInput.disabled = Boolean(modal.submitting);
      bindModalInputKeys(branchInput);
      branchField.appendChild(branchInput);
      body.appendChild(branchField);
      primaryFocusInput = branchInput;

      const previewEl = buildEl('div', 'agy-sb-modal-path-preview', '');
      previewEl.setAttribute('data-role', 'worktree-target-preview');
      const pathInput = buildEl('input', 'agy-sb-modal-input');
      pathInput.type = 'text';
      pathInput.setAttribute('data-field', 'worktree-path');
      pathInput.placeholder = t('dialog.worktreePathPlaceholder');
      pathInput.disabled = Boolean(modal.submitting);
      if (modal.path) {
        pathInput.value = String(modal.path);
      } else if (branchInput.value.trim()) {
        pathInput.value = computeSuggestedWorktreePath(modal.repoRoot, branchInput.value.trim(), configuredBase, useDefaultPath);
      }
      bindModalInputKeys(pathInput);

      const errEl = buildEl('div', 'agy-sb-field-error', modal.errorText || '');
      errEl.setAttribute('role', 'alert');
      if (!modal.errorText) errEl.hidden = true;

      const existingBtn = buildEl('button', 'agy-sb-modal-btn', t('dialog.worktreeUseExistingBranch'));
      existingBtn.type = 'button';
      existingBtn.setAttribute('data-action', 'use-existing-branch');
      existingBtn.disabled = Boolean(modal.submitting);
      existingBtn.hidden = !modal.branchAlreadyExists;

      const updatePreview = () => {
        const target = pathInput.value.trim();
        if (target) {
          previewEl.textContent = t('dialog.worktreePreviewPath', { path: target });
          previewEl.hidden = false;
        } else {
          previewEl.textContent = '';
          previewEl.hidden = true;
        }
      };

      const syncSuggestedPath = () => {
        if (pathEditedManually) {
          updatePreview();
          return;
        }
        const br = branchInput.value.trim();
        pathInput.value = br
          ? computeSuggestedWorktreePath(modal.repoRoot, br, configuredBase, useDefaultPath)
          : '';
        modal.path = pathInput.value;
        updatePreview();
      };
      updatePreview();

      branchInput.addEventListener('input', () => {
        modal.branch = branchInput.value;
        modal.branchAlreadyExists = false;
        existingBtn.hidden = true;
        if (modal.errorText) {
          modal.errorText = '';
          errEl.textContent = '';
          errEl.hidden = true;
        }
        syncSuggestedPath();
      });
      pathInput.addEventListener('input', () => {
        pathEditedManually = true;
        modal.pathEditedManually = true;
        modal.path = pathInput.value;
        if (modal.errorText) {
          modal.errorText = '';
          errEl.textContent = '';
          errEl.hidden = true;
        }
        updatePreview();
      });

      body.appendChild(previewEl);

      const chatRow = buildEl('label', 'agy-sb-modal-checkbox');
      const chatCb = buildEl('input');
      chatCb.type = 'checkbox';
      chatCb.checked = createAndChat;
      chatCb.disabled = Boolean(modal.submitting);
      chatCb.setAttribute('data-field', 'worktree-create-and-chat');
      chatCb.addEventListener('change', () => {
        createAndChat = Boolean(chatCb.checked);
        modal.createAndChat = createAndChat;
      });
      chatRow.appendChild(chatCb);
      chatRow.appendChild(buildEl('span', '', t('dialog.worktreeCreateAndChat')));
      body.appendChild(chatRow);

      const advToggle = buildEl('button', 'agy-sb-modal-advanced-toggle', `${showAdvanced ? '▾' : '▸'} ${t('dialog.worktreeAdvanced')}`);
      advToggle.type = 'button';
      advToggle.setAttribute('data-action', 'toggle-worktree-advanced');
      const advWrap = buildEl('div', 'agy-sb-modal-advanced-body');
      advWrap.hidden = !showAdvanced;
      advToggle.addEventListener('click', () => {
        showAdvanced = !showAdvanced;
        modal.showAdvanced = showAdvanced;
        advWrap.hidden = !showAdvanced;
        advToggle.textContent = `${showAdvanced ? '▾' : '▸'} ${t('dialog.worktreeAdvanced')}`;
      });
      body.appendChild(advToggle);

      const startPointField = buildEl('div', 'agy-sb-modal-field');
      const startPointInput = buildEl('input', 'agy-sb-modal-input');
      startPointInput.type = 'text';
      startPointInput.setAttribute('data-field', 'worktree-start-point');
      startPointInput.placeholder = t('dialog.worktreeStartPointPlaceholder');
      startPointInput.value = String(modal.startPoint || '');
      startPointInput.disabled = Boolean(modal.submitting);
      startPointInput.addEventListener('input', () => {
        modal.startPoint = startPointInput.value;
      });
      bindModalInputKeys(startPointInput);
      startPointField.appendChild(startPointInput);
      advWrap.appendChild(startPointField);

      const pathField = buildEl('div', 'agy-sb-modal-field');
      pathField.appendChild(pathInput);
      advWrap.appendChild(pathField);

      if (configuredBase) {
        const hintEl = buildEl('div', 'agy-sb-modal-hint', t('dialog.worktreeBaseHint', { path: configuredBase }));
        advWrap.appendChild(hintEl);

        const defaultRow = buildEl('label', 'agy-sb-modal-checkbox');
        const defaultCb = buildEl('input');
        defaultCb.type = 'checkbox';
        defaultCb.checked = useDefaultPath;
        defaultCb.disabled = Boolean(modal.submitting);
        defaultCb.setAttribute('data-field', 'worktree-use-default');
        defaultCb.addEventListener('change', () => {
          useDefaultPath = Boolean(defaultCb.checked);
          modal.useDefaultPath = useDefaultPath;
          pathEditedManually = false;
          modal.pathEditedManually = false;
          syncSuggestedPath();
        });
        defaultRow.appendChild(defaultCb);
        defaultRow.appendChild(buildEl('span', '', t('dialog.worktreeUseDefaultPath')));
        advWrap.appendChild(defaultRow);
      }
      body.appendChild(advWrap);
      body.appendChild(errEl);
      dialog.appendChild(body);

      const footer = buildEl('div', 'agy-sb-modal-footer');
      const cancelBtn = buildEl('button', 'agy-sb-modal-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.disabled = Boolean(modal.submitting);
      cancelBtn.setAttribute('data-action', 'cancel-modal');
      cancelBtn.addEventListener('click', () => closeModal());

      const okBtn = buildEl(
        'button',
        'agy-sb-modal-btn agy-sb-modal-btn-primary',
        modal.submitting ? t('dialog.worktreeCreating') : t('action.confirm')
      );
      okBtn.type = 'button';
      okBtn.disabled = Boolean(modal.submitting);
      okBtn.setAttribute('data-action', 'confirm-new-worktree');

      const setSubmittingUi = (busy) => {
        modal.submitting = busy;
        okBtn.disabled = busy;
        okBtn.textContent = busy ? t('dialog.worktreeCreating') : t('action.confirm');
        cancelBtn.disabled = busy;
        closeBtn.disabled = busy;
        existingBtn.disabled = busy;
        branchInput.disabled = busy;
        pathInput.disabled = busy;
        startPointInput.disabled = busy;
        chatCb.disabled = busy;
      };

      const submitNewWorktree = async (createBranchFlag = true) => {
        if (modal.submitting) return;
        const branch = branchInput.value.trim();
        const wtPath = pathInput.value.trim();
        const startPoint = startPointInput.value.trim();
        modal.branch = branch;
        modal.path = wtPath;
        modal.startPoint = startPoint;
        if (!branch) {
          const msg = t('error.missingBranchOrPath');
          modal.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
          focusModalInput(branchInput);
          return;
        }
        if (wtPath) {
          const pathCheck = validateClientWorktreePath(wtPath, { allowEmpty: true });
          if (!pathCheck.ok) {
            const msg = translateError(pathCheck.error, 'error.invalidWorktreePath');
            modal.errorText = msg;
            errEl.textContent = msg;
            errEl.hidden = false;
            return;
          }
        }
        setSubmittingUi(true);
        try {
          const res = await (/** @type {any} */ (ctx.bridge)).post('/worktree/mutate', {
            root: modal.repoRoot,
            action: 'add',
            branch,
            path: wtPath,
            useDefaultPath,
            useNativeWorktree: !pathEditedManually && !startPoint && createBranchFlag && !useDefaultPath,
            customPathProvided: Boolean(pathEditedManually),
            createBranch: createBranchFlag,
            ...(startPoint ? { startPoint } : {})
          });
          if (res?.ok) {
            const targetWtPath = res.targetPath || wtPath;
            const projId = modal.projectId || null;
            const projName = modal.projectName || '';
            closeModal({ force: true });
            await refreshBootstrap({ refreshWorktrees: true });
            if (createAndChat && targetWtPath) {
              const matchedProj = (orgState.projects || []).find((p) => p.id === projId)
                || (orgState.projects || []).find((p) => Array.isArray(p.worktrees) && p.worktrees.some((w) => isSameWorkspacePath(w.path, targetWtPath)));
              const matchedWt = matchedProj?.worktrees?.find((w) => isSameWorkspacePath(w.path, targetWtPath)) || null;
              if (matchedProj) {
                if (!isNodeExpanded('project', matchedProj.id)) {
                  await toggleCollapse('project', matchedProj.id, { currentExpanded: false });
                }
                if (matchedWt && !isNodeExpanded('worktree', matchedWt.worktreeId)) {
                  await toggleCollapse('worktree', matchedWt.worktreeId, { currentExpanded: false });
                }
                startDraftSession({
                  projectId: matchedProj.id,
                  nativeProjectId: matchedWt?.nativeProjectId || (matchedWt?.isMain ? matchedProj.nativeProjectId : null) || null,
                  parentNativeProjectId: matchedWt?.nativeParentProjectId || matchedProj.nativeProjectId || null,
                  nativeEnvironmentId: matchedWt?.nativeEnvironmentId || null,
                  nativeEnvironmentName: matchedWt?.nativeEnvironmentName || null,
                  projectName: matchedProj.name || projName,
                  worktreeId: matchedWt?.worktreeId || null,
                  worktreePath: matchedWt?.path || targetWtPath,
                  workspaceUri: matchedWt?.uri || '',
                  branch: matchedWt?.branch || branch,
                  isMainWorktree: Boolean(matchedWt?.isMain)
                });
              }
            }
          } else {
            const msg = res?.detail || translateError(res?.error, 'error.worktreeAddFailed');
            modal.errorText = msg;
            modal.branchAlreadyExists = res?.error === 'GIT_BRANCH_ALREADY_EXISTS';
            errEl.textContent = msg;
            errEl.hidden = false;
            existingBtn.hidden = !modal.branchAlreadyExists;
            setSubmittingUi(false);
          }
        } catch (err) {
          const msg = formatRemoteError('WORKTREE_ADD_FAILED', err?.message);
          modal.errorText = msg;
          errEl.textContent = msg;
          errEl.hidden = false;
          setSubmittingUi(false);
        }
      };

      modalSubmitHandler = () => submitNewWorktree(true);
      existingBtn.addEventListener('click', () => void submitNewWorktree(false));
      okBtn.addEventListener('click', () => void submitNewWorktree(true));

      footer.appendChild(existingBtn);
      footer.appendChild(cancelBtn);
      footer.appendChild(okBtn);
      dialog.appendChild(footer);
    } else if (modal.kind === 'new-project') {
      const tabsBar = buildEl('div', 'agy-sb-modal-tabs');
      tabsBar.setAttribute('role', 'tablist');
      const tabDefs = [
        { id: 'local', label: t('dialog.newProjectTabLocal') },
        { id: 'github', label: t('dialog.newProjectTabGithub') },
        { id: 'gdrive', label: t('dialog.newProjectTabGdrive') }
      ];
      for (const tabDef of tabDefs) {
        const tabBtn = buildEl('button', 'agy-sb-modal-tab', tabDef.label);
        tabBtn.type = 'button';
        tabBtn.setAttribute('role', 'tab');
        tabBtn.setAttribute('data-tab', tabDef.id);
        tabBtn.setAttribute('data-active', modal.tab === tabDef.id ? 'true' : 'false');
        tabBtn.setAttribute('aria-selected', modal.tab === tabDef.id ? 'true' : 'false');
        tabBtn.disabled = jobRunning || modal.submitting;
        tabBtn.addEventListener('click', () => {
          if (modal.tab === tabDef.id || jobRunning || modal.submitting) return;
          modal.tab = tabDef.id;
          modal.errorText = '';
          renderModal({ autoFocus: true });
          if (tabDef.id === 'github' && !modal.preflight?.github) {
            void loadRemotePreflight('github');
          } else if (tabDef.id === 'gdrive' && !modal.preflight?.gdrive) {
            void loadRemotePreflight('gdrive');
          }
        });
        tabsBar.appendChild(tabBtn);
      }
      dialog.appendChild(tabsBar);

      const body = buildEl('div', 'agy-sb-modal-body');

      const errEl = buildEl('div', 'agy-sb-modal-banner agy-sb-field-error', modal.errorText || '');
      errEl.setAttribute('data-tone', 'error');
      errEl.setAttribute('role', 'alert');
      if (!modal.errorText) errEl.hidden = true;
      const setModalError = (msg) => {
        modal.errorText = msg || '';
        errEl.textContent = modal.errorText;
        errEl.hidden = !modal.errorText;
      };
      body.appendChild(errEl);

      if (jobRunning && modal.activeJob) {
        const progBox = buildEl('div', 'agy-sb-modal-progress');
        progBox.setAttribute('data-role', 'remote-job-progress');
        const progRow = buildEl('div', 'agy-sb-modal-progress-row');
        progRow.appendChild(buildEl('span', '', formatRemoteJobStep(modal.activeJob.step)));
        const cancelJobBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-mini', t('dialog.remoteJobCancel'));
        cancelJobBtn.type = 'button';
        cancelJobBtn.disabled = modal.cancellingJob;
        cancelJobBtn.setAttribute('data-action', 'cancel-remote-job');
        cancelJobBtn.addEventListener('click', async () => {
          if (!modal.activeJob || modal.cancellingJob) return;
          modal.cancellingJob = true;
          cancelJobBtn.disabled = true;
          try {
            const cRes = await (/** @type {any} */ (ctx.bridge)).post('/project/remote/cancel', { jobId: modal.activeJob.jobId });
            if (cRes?.ok && cRes.job) applyRemoteJobUpdate(cRes.job);
          } catch {
            modal.cancellingJob = false;
            renderModal();
          }
        });
        progRow.appendChild(cancelJobBtn);
        progBox.appendChild(progRow);
        if (modal.activeJob.targetDir) {
          progBox.appendChild(buildEl('div', 'agy-sb-modal-path-preview', modal.activeJob.targetDir));
        }
        body.appendChild(progBox);
      }

      const buildGroupField = () => {
        const groupField = buildEl('div', 'agy-sb-modal-field');
        groupField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.projectGroupLabel')));
        const groupSelect = buildEl('select', 'agy-sb-modal-select');
        groupSelect.disabled = jobRunning || modal.submitting;
        groupSelect.setAttribute('data-field', 'project-group');
        const ungroupedOpt = buildEl('option', '', t('section.ungrouped'));
        ungroupedOpt.value = '';
        groupSelect.appendChild(ungroupedOpt);
        for (const g of orgState.groups) {
          const opt = buildEl('option', '', g.name);
          opt.value = g.id;
          groupSelect.appendChild(opt);
        }
        groupSelect.value = modal.groupId || '';
        groupSelect.addEventListener('change', (e) => {
          modal.groupId = String(e?.target?.value ?? groupSelect.value ?? '');
        });
        groupField.appendChild(groupSelect);
        return { groupField, groupSelect };
      };

      const footer = buildEl('div', 'agy-sb-modal-footer');
      const cancelBtn = buildEl('button', 'agy-sb-modal-btn', t('action.cancel'));
      cancelBtn.type = 'button';
      cancelBtn.disabled = jobRunning || modal.submitting;
      cancelBtn.setAttribute('data-action', 'cancel-modal');
      cancelBtn.addEventListener('click', () => closeModal());
      footer.appendChild(cancelBtn);

      if (modal.tab === 'local') {
        const nameField = buildEl('div', 'agy-sb-modal-field');
        nameField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.newProjectNameLabel')));
        const nameInput = buildEl('input', 'agy-sb-modal-input');
        nameInput.type = 'text';
        nameInput.setAttribute('data-field', 'project-name');
        nameInput.placeholder = t('dialog.newProjectNamePlaceholder');
        nameInput.value = String(modal.local.name || '');
        nameInput.disabled = modal.submitting;
        nameInput.addEventListener('input', (e) => {
          modal.local.name = String(e?.target?.value ?? nameInput.value ?? '');
          if (modal.errorText) setModalError('');
        });
        bindModalInputKeys(nameInput);
        nameField.appendChild(nameInput);
        body.appendChild(nameField);
        primaryFocusInput = nameInput;

        const pathField = buildEl('div', 'agy-sb-modal-field');
        pathField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.newProjectPathLabel')));
        const pathRow = buildEl('div', 'agy-sb-modal-path-row');
        const pathInput = buildEl('input', 'agy-sb-modal-input');
        pathInput.type = 'text';
        pathInput.setAttribute('data-field', 'project-path');
        pathInput.placeholder = t('dialog.newProjectPathPlaceholder');
        pathInput.value = String(modal.local.rootPath || '');
        pathInput.disabled = modal.submitting;
        pathInput.addEventListener('input', (e) => {
          modal.local.rootPath = String(e?.target?.value ?? pathInput.value ?? '');
          if (modal.errorText) setModalError('');
        });
        bindModalInputKeys(pathInput);
        pathRow.appendChild(pathInput);

        const syncLocalInputs = () => {
          modal.local.name = String(nameInput.value ?? modal.local.name ?? '');
          modal.local.rootPath = String(pathInput.value ?? modal.local.rootPath ?? '');
        };

        const pickDirBtn = buildEl(
          'button',
          'agy-sb-modal-btn',
          modal.local.pickingDir ? t('dialog.localBrowseSystemOpening') : t('dialog.localBrowseSystem')
        );
        pickDirBtn.type = 'button';
        pickDirBtn.disabled = modal.submitting || modal.local.pickingDir;
        pickDirBtn.setAttribute('data-action', 'local-pick-dir');
        pickDirBtn.addEventListener('click', () => {
          syncLocalInputs();
          void triggerLocalFolderPicker();
        });
        pathRow.appendChild(pickDirBtn);

        const toggleBrowserBtn = buildEl(
          'button',
          'agy-sb-modal-btn',
          modal.local.browserOpen ? t('dialog.localBrowseInlineHide') : t('dialog.localBrowseInline')
        );
        toggleBrowserBtn.type = 'button';
        toggleBrowserBtn.disabled = modal.submitting;
        toggleBrowserBtn.setAttribute('data-action', 'local-toggle-browser');
        toggleBrowserBtn.setAttribute('data-active', modal.local.browserOpen ? 'true' : 'false');
        toggleBrowserBtn.addEventListener('click', () => {
          syncLocalInputs();
          modal.local.browserOpen = !modal.local.browserOpen;
          if (modal.local.browserOpen) {
            void loadLocalBrowse(modal.local.rootPath || modal.local.browsePath || '', { fallbackToAncestor: true });
          } else {
            renderModal();
          }
        });
        pathRow.appendChild(toggleBrowserBtn);
        pathField.appendChild(pathRow);

        if (modal.local.browserOpen) {
          const browser = buildEl('div', 'agy-sb-modal-browser');
          browser.setAttribute('data-role', 'local-browser');

          const shortcutsBar = buildEl('div', 'agy-sb-modal-browser-shortcuts');
          const scLeft = buildEl('div', 'agy-sb-modal-browser-actions');
          const shortcuts = Array.isArray(modal.local.browseData?.shortcuts) ? modal.local.browseData.shortcuts : [];
          for (const sc of shortcuts) {
            const scLabel = sc.id === 'workspace'
              ? t('dialog.localBrowseWorkspace')
              : `~ ${t('dialog.localBrowseHome')}`;
            const scBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-mini', scLabel);
            scBtn.type = 'button';
            scBtn.disabled = modal.submitting || modal.local.browseLoading;
            scBtn.setAttribute('data-action', 'local-browse-shortcut');
            scBtn.setAttribute('data-shortcut', sc.id);
            scBtn.addEventListener('click', () => {
              syncLocalInputs();
              void loadLocalBrowse(sc.path, { fallbackToAncestor: false });
            });
            scLeft.appendChild(scBtn);
          }
          shortcutsBar.appendChild(scLeft);

          const hiddenBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-mini', t('dialog.localBrowseShowHidden'));
          hiddenBtn.type = 'button';
          hiddenBtn.disabled = modal.submitting || modal.local.browseLoading;
          hiddenBtn.setAttribute('data-action', 'local-browse-hidden');
          hiddenBtn.setAttribute('data-active', modal.local.showHidden ? 'true' : 'false');
          hiddenBtn.addEventListener('click', () => {
            syncLocalInputs();
            modal.local.showHidden = !modal.local.showHidden;
            void loadLocalBrowse(modal.local.browsePath || modal.local.rootPath || '', { fallbackToAncestor: true });
          });
          shortcutsBar.appendChild(hiddenBtn);
          browser.appendChild(shortcutsBar);

          const bBar = buildEl('div', 'agy-sb-modal-browser-bar');
          const currentBrowsePath = modal.local.browseData?.resolvedPath || modal.local.browsePath || '';
          const pathTextEl = buildEl('span', 'agy-sb-modal-browser-path', currentBrowsePath);
          pathTextEl.title = currentBrowsePath;
          bBar.appendChild(pathTextEl);

          const barActions = buildEl('div', 'agy-sb-modal-browser-actions');
          if (modal.local.browseData?.parentPath) {
            const upBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-mini', `.. ${t('dialog.browseUp')}`);
            upBtn.type = 'button';
            upBtn.disabled = modal.submitting || modal.local.browseLoading;
            upBtn.setAttribute('data-action', 'local-browse-up');
            upBtn.addEventListener('click', () => {
              syncLocalInputs();
              const parentP = modal.local.browseData?.parentPath;
              if (parentP) void loadLocalBrowse(parentP, { fallbackToAncestor: false });
            });
            barActions.appendChild(upBtn);
          }
          if (currentBrowsePath) {
            const useCurBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-mini', t('dialog.browseSelectCurrent'));
            useCurBtn.type = 'button';
            useCurBtn.disabled = modal.submitting || modal.local.browseLoading;
            useCurBtn.setAttribute('data-action', 'local-browse-select-current');
            useCurBtn.addEventListener('click', () => {
              syncLocalInputs();
              modal.local.rootPath = currentBrowsePath;
              modal.local.browserOpen = false;
              modal.errorText = '';
              renderModal();
            });
            barActions.appendChild(useCurBtn);
          }
          bBar.appendChild(barActions);
          browser.appendChild(bBar);

          const bList = buildEl('div', 'agy-sb-modal-browser-list');
          if (modal.local.browseLoading) {
            bList.appendChild(buildEl('div', 'agy-sb-modal-browser-empty', t('dialog.browseLoading')));
          } else if (modal.local.browseError && !modal.local.browseData?.entries?.length) {
            bList.appendChild(buildEl('div', 'agy-sb-modal-browser-empty', modal.local.browseError));
          } else if (!modal.local.browseData?.entries?.length) {
            bList.appendChild(buildEl('div', 'agy-sb-modal-browser-empty', t('dialog.browseEmpty')));
          } else {
            for (const ent of modal.local.browseData.entries) {
              const row = buildEl('div', 'agy-sb-modal-browser-row');
              const itemBtn = buildEl('button', 'agy-sb-modal-browser-item');
              itemBtn.type = 'button';
              itemBtn.setAttribute('data-selected', modal.local.rootPath === ent.path ? 'true' : 'false');
              itemBtn.setAttribute('data-entry-name', ent.name);
              itemBtn.setAttribute('data-entry-path', ent.path);
              itemBtn.disabled = modal.submitting;
              itemBtn.appendChild(buildEl('span', 'agy-sb-modal-browser-name', ent.name));
              if (ent.isGitRepo) {
                itemBtn.appendChild(buildEl('span', 'agy-sb-modal-browser-badge', 'Git'));
              }
              itemBtn.addEventListener('click', () => {
                syncLocalInputs();
                modal.local.rootPath = ent.path;
                modal.errorText = '';
                renderModal();
              });
              itemBtn.addEventListener('dblclick', () => {
                syncLocalInputs();
                modal.local.rootPath = ent.path;
                modal.errorText = '';
                void loadLocalBrowse(ent.path, { fallbackToAncestor: false });
              });
              row.appendChild(itemBtn);

              const enterBtn = buildEl('button', 'agy-sb-modal-browser-enter', `${t('dialog.localBrowseEnter')} ›`);
              enterBtn.type = 'button';
              enterBtn.title = t('dialog.localBrowseEnter');
              enterBtn.disabled = modal.submitting;
              enterBtn.setAttribute('data-action', 'local-browse-enter');
              enterBtn.setAttribute('data-entry-path', ent.path);
              enterBtn.addEventListener('click', () => {
                syncLocalInputs();
                modal.local.rootPath = ent.path;
                modal.errorText = '';
                void loadLocalBrowse(ent.path, { fallbackToAncestor: false });
              });
              row.appendChild(enterBtn);
              bList.appendChild(row);
            }
          }
          browser.appendChild(bList);
          pathField.appendChild(browser);
        }
        body.appendChild(pathField);

        const { groupField, groupSelect } = buildGroupField();
        body.appendChild(groupField);

        const createDirLabel = buildEl('label', 'agy-sb-modal-checkbox');
        const createDirCheckbox = buildEl('input');
        createDirCheckbox.type = 'checkbox';
        createDirCheckbox.checked = Boolean(modal.local.createDir);
        createDirCheckbox.disabled = modal.submitting;
        createDirCheckbox.setAttribute('data-field', 'project-create-dir');
        createDirCheckbox.addEventListener('change', () => {
          modal.local.createDir = Boolean(createDirCheckbox.checked);
        });
        createDirLabel.appendChild(createDirCheckbox);
        createDirLabel.appendChild(buildEl('span', '', t('dialog.newProjectCreateDir')));
        body.appendChild(createDirLabel);

        const okBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-primary', t('action.confirm'));
        okBtn.type = 'button';
        okBtn.disabled = modal.submitting;
        okBtn.setAttribute('data-action', 'confirm-new-project');

        const submitLocalProject = async () => {
          if (modal.submitting) return;
          const name = String(nameInput.value ?? modal.local.name ?? '').trim();
          const rootPath = String(pathInput.value ?? modal.local.rootPath ?? '').trim();
          const groupId = String(groupSelect.value ?? modal.groupId ?? '');
          const createDir = Boolean(createDirCheckbox.checked);
          modal.local.name = name;
          modal.local.rootPath = rootPath;
          modal.groupId = groupId;
          modal.local.createDir = createDir;

          if (!rootPath) {
            setModalError(t('error.invalidPath'));
            focusModalInput(pathInput);
            return;
          }
          const pathCheck = validateClientWorktreePath(rootPath, { allowEmpty: false });
          if (!pathCheck.ok) {
            setModalError(translateError(pathCheck.error, 'error.invalidPath'));
            focusModalInput(pathInput);
            return;
          }

          modal.submitting = true;
          okBtn.disabled = true;
          try {
            const res = await (/** @type {any} */ (ctx.bridge)).post('/org/project', {
              action: 'create',
              name,
              rootPath,
              groupId: groupId || null,
              createDir
            });
            if (res?.ok) {
              closeModal({ force: true });
              await refreshBootstrap({ refreshWorktrees: true });
            } else {
              modal.submitting = false;
              okBtn.disabled = false;
              setModalError(translateError(res?.error, 'error.updateProjectFailed'));
            }
          } catch (err) {
            modal.submitting = false;
            okBtn.disabled = false;
            setModalError(formatRemoteError('UPDATE_PROJECT_FAILED', err?.message));
          }
        };
        modalSubmitHandler = submitLocalProject;
        okBtn.addEventListener('click', () => void submitLocalProject());
        footer.appendChild(okBtn);
      } else if (modal.tab === 'github') {
        const ghInfo = modal.preflight?.github || null;
        const defaultWtRoot = getDefaultWorktreeRootForModal();

        const envRow = buildEl('div', 'agy-sb-modal-row');
        envRow.appendChild(buildEl('span', 'agy-sb-modal-label', t('dialog.remoteTargetWorkspaceLabel')));
        const recheckBtn = buildEl(
          'button',
          'agy-sb-modal-btn agy-sb-modal-btn-mini',
          modal.preflightLoading ? t('dialog.checkingEnv') : t('dialog.recheckEnv')
        );
        recheckBtn.type = 'button';
        recheckBtn.disabled = modal.preflightLoading || jobRunning;
        recheckBtn.setAttribute('data-action', 'recheck-remote-env');
        recheckBtn.addEventListener('click', () => void loadRemotePreflight('github'));
        envRow.appendChild(recheckBtn);
        body.appendChild(envRow);

        const wtRootBox = buildEl('div', 'agy-sb-modal-path-preview', defaultWtRoot || '—');
        wtRootBox.setAttribute('data-role', 'remote-worktree-root');
        body.appendChild(wtRootBox);

        if (ghInfo && !ghInfo.gitInstalled) {
          const warn = buildEl('div', 'agy-sb-modal-banner', t('dialog.ghGitMissing', { hint: ghInfo.installHints?.git || 'git' }));
          warn.setAttribute('data-tone', 'warn');
          body.appendChild(warn);
        } else if (ghInfo && !ghInfo.ghAuthenticated) {
          const info = buildEl('div', 'agy-sb-modal-banner', t('dialog.ghNotAuthed', { hint: ghInfo.installHints?.ghLogin || 'gh auth login' }));
          body.appendChild(info);
        } else if (ghInfo?.ghAuthenticated && ghInfo.activeAccount) {
          const info = buildEl('div', 'agy-sb-modal-banner', t('dialog.ghAuthedAs', { account: ghInfo.activeAccount }));
          body.appendChild(info);
        }

        const repoField = buildEl('div', 'agy-sb-modal-field');
        repoField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.ghRepoSpecLabel')));
        const repoInput = buildEl('input', 'agy-sb-modal-input');
        repoInput.type = 'text';
        repoInput.setAttribute('data-field', 'github-repo-spec');
        repoInput.placeholder = t('dialog.ghRepoSpecPlaceholder');
        repoInput.value = String(modal.github.repoSpec || '');
        repoInput.disabled = jobRunning;
        bindModalInputKeys(repoInput);
        repoField.appendChild(repoInput);
        body.appendChild(repoField);
        primaryFocusInput = repoInput;

        if (ghInfo?.ghAuthenticated && (modal.github.repos.length > 0 || modal.github.reposLoading)) {
          const pickField = buildEl('div', 'agy-sb-modal-field');
          pickField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.ghPickMyRepo')));
          const pickSel = buildEl('select', 'agy-sb-modal-select');
          pickSel.setAttribute('data-field', 'github-repo-pick');
          pickSel.disabled = jobRunning || modal.github.reposLoading;
          const blankOpt = buildEl('option', '', modal.github.reposLoading ? t('dialog.ghLoadingRepos') : '—');
          blankOpt.value = '';
          pickSel.appendChild(blankOpt);
          for (const r of modal.github.repos) {
            const opt = buildEl('option', '', `${r.nameWithOwner} (${r.isPrivate ? 'private' : 'public'})`);
            opt.value = r.nameWithOwner;
            pickSel.appendChild(opt);
          }
          pickSel.addEventListener('change', () => {
            const val = String(pickSel.value || '').trim();
            if (!val) return;
            modal.github.repoSpec = val;
            repoInput.value = val;
            const derived = extractGithubRepoName(val);
            if (derived) {
              if (!modal.github.dirNameEdited) {
                modal.github.dirName = derived;
                dirInput.value = derived;
              }
              if (!modal.github.projectNameEdited) {
                modal.github.projectName = derived;
                projNameInput.value = derived;
              }
            }
            updateGhPreview();
          });
          pickField.appendChild(pickSel);
          body.appendChild(pickField);
        }

        const grid1 = buildEl('div', 'agy-sb-modal-grid');
        const branchField = buildEl('div', 'agy-sb-modal-field');
        branchField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.ghBranchLabel')));
        const branchInput = buildEl('input', 'agy-sb-modal-input');
        branchInput.type = 'text';
        branchInput.setAttribute('data-field', 'github-branch');
        branchInput.placeholder = t('dialog.ghBranchPlaceholder');
        branchInput.value = String(modal.github.branch || '');
        branchInput.disabled = jobRunning;
        branchInput.addEventListener('input', (e) => {
          modal.github.branch = String(e?.target?.value ?? branchInput.value ?? '');
        });
        bindModalInputKeys(branchInput);
        branchField.appendChild(branchInput);
        grid1.appendChild(branchField);

        const dirField = buildEl('div', 'agy-sb-modal-field');
        dirField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.remoteDirNameLabel')));
        const dirInput = buildEl('input', 'agy-sb-modal-input');
        dirInput.type = 'text';
        dirInput.setAttribute('data-field', 'remote-dir-name');
        dirInput.placeholder = t('dialog.remoteDirNamePlaceholder');
        dirInput.value = String(modal.github.dirName || '');
        dirInput.disabled = jobRunning;
        bindModalInputKeys(dirInput);
        dirField.appendChild(dirInput);
        grid1.appendChild(dirField);
        body.appendChild(grid1);

        const grid2 = buildEl('div', 'agy-sb-modal-grid');
        const projNameField = buildEl('div', 'agy-sb-modal-field');
        projNameField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.newProjectNameLabel')));
        const projNameInput = buildEl('input', 'agy-sb-modal-input');
        projNameInput.type = 'text';
        projNameInput.setAttribute('data-field', 'remote-project-name');
        projNameInput.placeholder = t('dialog.newProjectNamePlaceholder');
        projNameInput.value = String(modal.github.projectName || '');
        projNameInput.disabled = jobRunning;
        projNameInput.addEventListener('input', (e) => {
          modal.github.projectName = String(e?.target?.value ?? projNameInput.value ?? '');
          modal.github.projectNameEdited = modal.github.projectName.trim().length > 0;
        });
        bindModalInputKeys(projNameInput);
        projNameField.appendChild(projNameInput);
        grid2.appendChild(projNameField);

        const { groupField, groupSelect } = buildGroupField();
        grid2.appendChild(groupField);
        body.appendChild(grid2);

        const previewEl = buildEl('div', 'agy-sb-modal-path-preview', '');
        previewEl.setAttribute('data-role', 'remote-target-preview');
        const updateGhPreview = () => {
          const folder = String(dirInput.value || modal.github.dirName || extractGithubRepoName(repoInput.value || modal.github.repoSpec) || '').trim();
          const full = folder && defaultWtRoot ? joinLocalDir(defaultWtRoot, folder) : defaultWtRoot;
          previewEl.textContent = full ? t('dialog.remoteTargetPreview', { path: full }) : '';
          previewEl.hidden = !full;
        };
        repoInput.addEventListener('input', (e) => {
          const val = String(e?.target?.value ?? repoInput.value ?? '');
          modal.github.repoSpec = val;
          const derived = extractGithubRepoName(val);
          if (derived) {
            if (!modal.github.dirNameEdited) {
              modal.github.dirName = derived;
              dirInput.value = derived;
            }
            if (!modal.github.projectNameEdited) {
              modal.github.projectName = derived;
              projNameInput.value = derived;
            }
          }
          if (modal.errorText) setModalError('');
          updateGhPreview();
        });
        dirInput.addEventListener('input', (e) => {
          const val = String(e?.target?.value ?? dirInput.value ?? '');
          modal.github.dirName = val;
          modal.github.dirNameEdited = val.trim().length > 0;
          if (!modal.github.projectNameEdited) {
            modal.github.projectName = val.trim();
            projNameInput.value = val.trim();
          }
          updateGhPreview();
        });
        updateGhPreview();
        body.appendChild(previewEl);

        const okBtn = buildEl(
          'button',
          'agy-sb-modal-btn agy-sb-modal-btn-primary',
          jobRunning ? t('dialog.remoteJobRunning') : t('dialog.remotePullSubmit')
        );
        okBtn.type = 'button';
        okBtn.disabled = jobRunning || (ghInfo ? !ghInfo.gitInstalled : false);
        okBtn.setAttribute('data-action', 'confirm-remote-project');

        const submitGithubProject = async () => {
          if (isRemoteJobRunning()) return;
          const repoSpec = String(repoInput.value ?? modal.github.repoSpec ?? '').trim();
          const branch = String(branchInput.value ?? modal.github.branch ?? '').trim();
          const dirName = String(dirInput.value ?? modal.github.dirName ?? extractGithubRepoName(repoSpec) ?? '').trim();
          const projectName = String(projNameInput.value ?? modal.github.projectName ?? dirName ?? '').trim();
          const groupId = String(groupSelect.value ?? modal.groupId ?? '');
          modal.github.repoSpec = repoSpec;
          modal.github.branch = branch;
          modal.github.dirName = dirName;
          modal.github.projectName = projectName;
          modal.groupId = groupId;

          if (!repoSpec) {
            setModalError(t('error.missingRepoSpec'));
            focusModalInput(repoInput);
            return;
          }
          setModalError('');
          okBtn.disabled = true;
          try {
            const res = await (/** @type {any} */ (ctx.bridge)).post('/project/remote/start', {
              provider: 'github',
              mode: 'gh_clone',
              localDirName: dirName || undefined,
              projectName: projectName || undefined,
              groupId: groupId || null,
              github: {
                repoSpec,
                ...(branch ? { branch } : {})
              }
            });
            if (res?.ok && res.job) {
              modal.activeJob = res.job;
              if (res.job.status === 'running') {
                startModalJobPoll(res.job.jobId);
                renderModal();
              } else {
                applyRemoteJobUpdate(res.job);
              }
            } else {
              okBtn.disabled = false;
              setModalError(formatRemoteError(res?.error, res?.message));
            }
          } catch (err) {
            okBtn.disabled = false;
            setModalError(formatRemoteError('GIT_CLONE_FAILED', err?.message));
          }
        };
        modalSubmitHandler = submitGithubProject;
        okBtn.addEventListener('click', () => void submitGithubProject());
        footer.appendChild(okBtn);
      } else if (modal.tab === 'gdrive') {
        const gdInfo = modal.preflight?.gdrive || null;
        const defaultWtRoot = getDefaultWorktreeRootForModal();

        const envRow = buildEl('div', 'agy-sb-modal-row');
        envRow.appendChild(buildEl('span', 'agy-sb-modal-label', t('dialog.remoteTargetWorkspaceLabel')));
        const recheckBtn = buildEl(
          'button',
          'agy-sb-modal-btn agy-sb-modal-btn-mini',
          modal.preflightLoading ? t('dialog.checkingEnv') : t('dialog.recheckEnv')
        );
        recheckBtn.type = 'button';
        recheckBtn.disabled = modal.preflightLoading || jobRunning;
        recheckBtn.setAttribute('data-action', 'recheck-remote-env');
        recheckBtn.addEventListener('click', () => void loadRemotePreflight('gdrive'));
        envRow.appendChild(recheckBtn);
        body.appendChild(envRow);

        const wtRootBox = buildEl('div', 'agy-sb-modal-path-preview', defaultWtRoot || '—');
        wtRootBox.setAttribute('data-role', 'remote-worktree-root');
        body.appendChild(wtRootBox);

        let gdSourceInput = null;
        let gdCliSourceInput = null;
        let gdRemoteSelect = null;
        let gdCliToolSelect = null;

        if (!gdInfo || gdInfo.tier === 'unavailable') {
          const warn = buildEl('div', 'agy-sb-modal-banner');
          warn.setAttribute('data-tone', 'warn');
          warn.setAttribute('data-role', 'gdrive-unavailable');
          warn.appendChild(buildEl('strong', '', t('dialog.gdUnavailableTitle')));
          warn.appendChild(buildEl('span', '', t('dialog.gdUnavailableDesc')));
          body.appendChild(warn);

          const srcField = buildEl('div', 'agy-sb-modal-field');
          srcField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.gdSourcePathLabel')));
          gdSourceInput = buildEl('input', 'agy-sb-modal-input');
          gdSourceInput.type = 'text';
          gdSourceInput.setAttribute('data-field', 'gdrive-source-path');
          gdSourceInput.placeholder = t('dialog.gdSourcePathPlaceholder');
          gdSourceInput.value = String(modal.gdrive.sourcePath || '');
          gdSourceInput.disabled = jobRunning;
          srcField.appendChild(gdSourceInput);
          body.appendChild(srcField);
          primaryFocusInput = gdSourceInput;
        } else if (gdInfo.tier === 'mount') {
          const info = buildEl('div', 'agy-sb-modal-banner');
          info.setAttribute('data-role', 'gdrive-mount-tier');
          info.appendChild(buildEl('strong', '', t('dialog.gdMountTierTitle')));
          info.appendChild(buildEl('span', '', t('dialog.gdMountPullHint')));
          body.appendChild(info);

          if (Array.isArray(gdInfo.mounts) && gdInfo.mounts.length > 0) {
            const mountField = buildEl('div', 'agy-sb-modal-field');
            mountField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.gdMountSelectLabel')));
            const mountSel = buildEl('select', 'agy-sb-modal-select');
            mountSel.setAttribute('data-field', 'gdrive-mount-select');
            mountSel.disabled = jobRunning;
            for (const m of gdInfo.mounts) {
              const opt = buildEl('option', '', m.account || m.myDrivePath);
              opt.value = m.myDrivePath;
              mountSel.appendChild(opt);
            }
            mountSel.value = modal.gdrive.mountPath || gdInfo.mounts[0].myDrivePath;
            mountSel.addEventListener('change', () => {
              const nextMount = String(mountSel.value || '');
              modal.gdrive.mountPath = nextMount;
              modal.gdrive.sourcePath = nextMount;
              void loadGdriveBrowse(nextMount);
            });
            mountField.appendChild(mountSel);
            body.appendChild(mountField);
          }

          const browser = buildEl('div', 'agy-sb-modal-browser');
          browser.setAttribute('data-role', 'gdrive-browser');
          const bBar = buildEl('div', 'agy-sb-modal-browser-bar');
          bBar.appendChild(buildEl('span', 'agy-sb-modal-browser-path', modal.gdrive.browsePath || modal.gdrive.mountPath || ''));
          if (modal.gdrive.browseData?.parentPath) {
            const upBtn = buildEl('button', 'agy-sb-modal-btn agy-sb-modal-btn-mini', `.. ${t('dialog.browseUp')}`);
            upBtn.type = 'button';
            upBtn.disabled = jobRunning;
            upBtn.setAttribute('data-action', 'gdrive-browse-up');
            upBtn.addEventListener('click', () => {
              const parentP = modal.gdrive.browseData?.parentPath;
              if (parentP) {
                modal.gdrive.sourcePath = parentP;
                void loadGdriveBrowse(parentP);
              }
            });
            bBar.appendChild(upBtn);
          }
          browser.appendChild(bBar);

          const bList = buildEl('div', 'agy-sb-modal-browser-list');
          if (modal.gdrive.browseLoading) {
            bList.appendChild(buildEl('div', 'agy-sb-modal-browser-empty', t('dialog.browseLoading')));
          } else if (!modal.gdrive.browseData?.entries?.length) {
            bList.appendChild(buildEl('div', 'agy-sb-modal-browser-empty', t('dialog.browseEmpty')));
          } else {
            for (const ent of modal.gdrive.browseData.entries) {
              const itemBtn = buildEl('button', 'agy-sb-modal-browser-item', ent.name);
              itemBtn.type = 'button';
              itemBtn.setAttribute('data-selected', modal.gdrive.sourcePath === ent.path ? 'true' : 'false');
              itemBtn.setAttribute('data-entry-name', ent.name);
              itemBtn.disabled = jobRunning;
              itemBtn.addEventListener('click', () => {
                modal.gdrive.sourcePath = ent.path;
                if (!modal.gdrive.dirNameEdited) modal.gdrive.dirName = ent.name;
                if (!modal.gdrive.projectNameEdited) modal.gdrive.projectName = ent.name;
                renderModal();
              });
              itemBtn.addEventListener('dblclick', () => {
                modal.gdrive.sourcePath = ent.path;
                if (!modal.gdrive.dirNameEdited) modal.gdrive.dirName = ent.name;
                if (!modal.gdrive.projectNameEdited) modal.gdrive.projectName = ent.name;
                void loadGdriveBrowse(ent.path);
              });
              bList.appendChild(itemBtn);
            }
          }
          browser.appendChild(bList);
          body.appendChild(browser);

          const srcField = buildEl('div', 'agy-sb-modal-field');
          srcField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.gdSourcePathLabel')));
          gdSourceInput = buildEl('input', 'agy-sb-modal-input');
          gdSourceInput.type = 'text';
          gdSourceInput.setAttribute('data-field', 'gdrive-source-path');
          gdSourceInput.placeholder = t('dialog.gdSourcePathPlaceholder');
          gdSourceInput.value = String(modal.gdrive.sourcePath || '');
          gdSourceInput.disabled = jobRunning;
          srcField.appendChild(gdSourceInput);
          body.appendChild(srcField);
          primaryFocusInput = gdSourceInput;
        } else if (gdInfo.tier === 'cli') {
          const info = buildEl('div', 'agy-sb-modal-banner');
          info.setAttribute('data-role', 'gdrive-cli-tier');
          info.appendChild(buildEl('strong', '', t('dialog.gdCliTierTitle', { tool: modal.gdrive.cliTool })));
          info.appendChild(buildEl('span', '', t('dialog.gdCliPullHint')));
          body.appendChild(info);

          const hasRclone = Boolean(gdInfo.rclone?.driveRemotes?.length);
          const hasGdriveCli = Boolean(gdInfo.gdriveCli?.authenticated);
          if (hasRclone && hasGdriveCli) {
            const toolField = buildEl('div', 'agy-sb-modal-field');
            toolField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.gdCliToolLabel')));
            gdCliToolSelect = buildEl('select', 'agy-sb-modal-select');
            gdCliToolSelect.setAttribute('data-field', 'gdrive-cli-tool');
            gdCliToolSelect.disabled = jobRunning;
            const rcOpt = buildEl('option', '', 'rclone');
            rcOpt.value = 'rclone';
            const gdOpt = buildEl('option', '', 'gdrive');
            gdOpt.value = 'gdrive';
            gdCliToolSelect.appendChild(rcOpt);
            gdCliToolSelect.appendChild(gdOpt);
            gdCliToolSelect.value = modal.gdrive.cliTool;
            gdCliToolSelect.addEventListener('change', () => {
              modal.gdrive.cliTool = gdCliToolSelect.value === 'gdrive' ? 'gdrive' : 'rclone';
              renderModal();
            });
            toolField.appendChild(gdCliToolSelect);
            body.appendChild(toolField);
          }

          if (modal.gdrive.cliTool === 'rclone' && hasRclone) {
            const remField = buildEl('div', 'agy-sb-modal-field');
            remField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.gdRemoteNameLabel')));
            gdRemoteSelect = buildEl('select', 'agy-sb-modal-select');
            gdRemoteSelect.setAttribute('data-field', 'gdrive-remote-name');
            gdRemoteSelect.disabled = jobRunning;
            for (const rem of gdInfo.rclone.driveRemotes) {
              const opt = buildEl('option', '', rem);
              opt.value = rem;
              gdRemoteSelect.appendChild(opt);
            }
            gdRemoteSelect.value = modal.gdrive.remoteName || gdInfo.rclone.driveRemotes[0];
            modal.gdrive.remoteName = gdRemoteSelect.value;
            gdRemoteSelect.addEventListener('change', () => {
              modal.gdrive.remoteName = String(gdRemoteSelect.value || '');
            });
            remField.appendChild(gdRemoteSelect);
            body.appendChild(remField);
          }

          const srcField = buildEl('div', 'agy-sb-modal-field');
          srcField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.gdFolderIdLabel')));
          gdCliSourceInput = buildEl('input', 'agy-sb-modal-input');
          gdCliSourceInput.type = 'text';
          gdCliSourceInput.setAttribute('data-field', 'gdrive-folder-source');
          gdCliSourceInput.placeholder = t('dialog.gdFolderIdPlaceholder');
          gdCliSourceInput.value = String(modal.gdrive.folderIdOrPath || '');
          gdCliSourceInput.disabled = jobRunning;
          srcField.appendChild(gdCliSourceInput);
          body.appendChild(srcField);
          primaryFocusInput = gdCliSourceInput;
        }

        const gridGd = buildEl('div', 'agy-sb-modal-grid');
        const dirField = buildEl('div', 'agy-sb-modal-field');
        dirField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.remoteDirNameLabel')));
        const dirInput = buildEl('input', 'agy-sb-modal-input');
        dirInput.type = 'text';
        dirInput.setAttribute('data-field', 'remote-dir-name');
        dirInput.placeholder = t('dialog.remoteDirNamePlaceholder');
        dirInput.value = String(modal.gdrive.dirName || '');
        dirInput.disabled = jobRunning;
        bindModalInputKeys(dirInput);
        dirField.appendChild(dirInput);
        gridGd.appendChild(dirField);

        const projNameField = buildEl('div', 'agy-sb-modal-field');
        projNameField.appendChild(buildEl('label', 'agy-sb-modal-label', t('dialog.newProjectNameLabel')));
        const projNameInput = buildEl('input', 'agy-sb-modal-input');
        projNameInput.type = 'text';
        projNameInput.setAttribute('data-field', 'remote-project-name');
        projNameInput.placeholder = t('dialog.newProjectNamePlaceholder');
        projNameInput.value = String(modal.gdrive.projectName || '');
        projNameInput.disabled = jobRunning;
        projNameInput.addEventListener('input', (e) => {
          modal.gdrive.projectName = String(e?.target?.value ?? projNameInput.value ?? '');
          modal.gdrive.projectNameEdited = modal.gdrive.projectName.trim().length > 0;
        });
        bindModalInputKeys(projNameInput);
        projNameField.appendChild(projNameInput);
        gridGd.appendChild(projNameField);
        body.appendChild(gridGd);

        const { groupField, groupSelect } = buildGroupField();
        body.appendChild(groupField);

        const previewEl = buildEl('div', 'agy-sb-modal-path-preview', '');
        previewEl.setAttribute('data-role', 'remote-target-preview');
        const updateGdPreview = () => {
          const fallbackName = gdInfo?.tier === 'cli'
            ? basenameOfLocalPath(gdCliSourceInput?.value || modal.gdrive.folderIdOrPath)
            : basenameOfLocalPath(gdSourceInput?.value || modal.gdrive.sourcePath);
          const folder = String(dirInput.value || modal.gdrive.dirName || fallbackName || '').trim();
          const full = folder && defaultWtRoot ? joinLocalDir(defaultWtRoot, folder) : defaultWtRoot;
          previewEl.textContent = full ? t('dialog.remoteTargetPreview', { path: full }) : '';
          previewEl.hidden = !full;
        };
        if (gdSourceInput) {
          bindModalInputKeys(gdSourceInput);
          gdSourceInput.addEventListener('input', (e) => {
            const val = String(e?.target?.value ?? gdSourceInput.value ?? '');
            modal.gdrive.sourcePath = val;
            const derived = basenameOfLocalPath(val);
            if (derived) {
              if (!modal.gdrive.dirNameEdited) {
                modal.gdrive.dirName = derived;
                dirInput.value = derived;
              }
              if (!modal.gdrive.projectNameEdited) {
                modal.gdrive.projectName = derived;
                projNameInput.value = derived;
              }
            }
            if (modal.errorText) setModalError('');
            updateGdPreview();
          });
        }
        if (gdCliSourceInput) {
          bindModalInputKeys(gdCliSourceInput);
          gdCliSourceInput.addEventListener('input', (e) => {
            const val = String(e?.target?.value ?? gdCliSourceInput.value ?? '');
            modal.gdrive.folderIdOrPath = val;
            const derived = basenameOfLocalPath(val);
            if (derived && !/^https?:\/\//i.test(val)) {
              if (!modal.gdrive.dirNameEdited) {
                modal.gdrive.dirName = derived;
                dirInput.value = derived;
              }
              if (!modal.gdrive.projectNameEdited) {
                modal.gdrive.projectName = derived;
                projNameInput.value = derived;
              }
            }
            if (modal.errorText) setModalError('');
            updateGdPreview();
          });
        }
        dirInput.addEventListener('input', (e) => {
          const val = String(e?.target?.value ?? dirInput.value ?? '');
          modal.gdrive.dirName = val;
          modal.gdrive.dirNameEdited = val.trim().length > 0;
          if (!modal.gdrive.projectNameEdited) {
            modal.gdrive.projectName = val.trim();
            projNameInput.value = val.trim();
          }
          updateGdPreview();
        });
        updateGdPreview();
        body.appendChild(previewEl);

        const okBtn = buildEl(
          'button',
          'agy-sb-modal-btn agy-sb-modal-btn-primary',
          jobRunning ? t('dialog.remoteJobRunning') : t('dialog.remotePullSubmit')
        );
        okBtn.type = 'button';
        okBtn.disabled = jobRunning;
        okBtn.setAttribute('data-action', 'confirm-remote-project');

        const submitGdriveProject = async () => {
          if (isRemoteJobRunning()) return;
          const dirName = String(dirInput.value ?? modal.gdrive.dirName ?? '').trim();
          const projectName = String(projNameInput.value ?? modal.gdrive.projectName ?? dirName ?? '').trim();
          const groupId = String(groupSelect.value ?? modal.groupId ?? '');
          modal.gdrive.dirName = dirName;
          modal.gdrive.projectName = projectName;
          modal.groupId = groupId;

          let payload = null;
          if (gdInfo?.tier === 'cli') {
            const folderIdOrPath = String(gdCliSourceInput?.value ?? modal.gdrive.folderIdOrPath ?? '').trim();
            const remoteName = String(gdRemoteSelect?.value ?? modal.gdrive.remoteName ?? '').trim();
            modal.gdrive.folderIdOrPath = folderIdOrPath;
            modal.gdrive.remoteName = remoteName;
            if (!folderIdOrPath) {
              setModalError(t('error.invalidGdriveSource'));
              focusModalInput(gdCliSourceInput);
              return;
            }
            payload = {
              provider: 'gdrive',
              mode: 'gdrive_cli_pull',
              localDirName: dirName || undefined,
              projectName: projectName || undefined,
              groupId: groupId || null,
              gdrive: {
                cliTool: modal.gdrive.cliTool,
                remoteName: remoteName || undefined,
                folderIdOrPath
              }
            };
          } else {
            const sourcePath = String(gdSourceInput?.value ?? modal.gdrive.sourcePath ?? '').trim();
            modal.gdrive.sourcePath = sourcePath;
            if (!sourcePath) {
              setModalError(gdInfo?.tier === 'unavailable' ? t('error.gdriveUnavailable') : t('error.invalidGdriveSource'));
              focusModalInput(gdSourceInput);
              return;
            }
            const matchedMount = (gdInfo?.mounts || []).find((m) => m.myDrivePath === modal.gdrive.mountPath);
            payload = {
              provider: 'gdrive',
              mode: 'gdrive_mount_pull',
              localDirName: dirName || undefined,
              projectName: projectName || undefined,
              groupId: groupId || null,
              gdrive: {
                sourcePath,
                account: matchedMount?.account || undefined
              }
            };
          }

          setModalError('');
          okBtn.disabled = true;
          try {
            const res = await (/** @type {any} */ (ctx.bridge)).post('/project/remote/start', payload);
            if (res?.ok && res.job) {
              modal.activeJob = res.job;
              if (res.job.status === 'running') {
                startModalJobPoll(res.job.jobId);
                renderModal();
              } else {
                applyRemoteJobUpdate(res.job);
              }
            } else {
              okBtn.disabled = false;
              setModalError(formatRemoteError(res?.error, res?.message));
            }
          } catch (err) {
            okBtn.disabled = false;
            setModalError(formatRemoteError('GDRIVE_PULL_FAILED', err?.message));
          }
        };
        modalSubmitHandler = submitGdriveProject;
        okBtn.addEventListener('click', () => void submitGdriveProject());
        footer.appendChild(okBtn);
      }

      dialog.appendChild(body);
      dialog.appendChild(footer);
    }

    backdrop.appendChild(dialog);
    sr.appendChild(backdrop);

    if (autoFocus && primaryFocusInput) {
      focusModalInput(primaryFocusInput);
    }
  }

  function render() {
    if (disposed || !contentEl) return;
    shellEl?.setAttribute?.('data-dragging-active', isDragging ? 'true' : 'false');
    const prevScrollTop = bodyElRef ? (Number(bodyElRef.scrollTop) || 0) : 0;
    activeDropRowEl = null;
    dragSourceRowEl = null;
    pendingRenderMenuSpec = null;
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
          const hideRes = await (/** @type {any} */ (ctx.bridge)).post('/session/delete', { cascadeId: hideCid, mode: 'local_hide' });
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

    if (backgroundTranscriptBanner) {
      const bt = buildEl('div', 'agy-sb-bg-transcript');
      bt.setAttribute('data-banner', 'background-transcript');
      const head = buildEl('div', 'agy-sb-bg-transcript-head');
      const sourceLabel = backgroundTranscriptBanner.agentSource === 'external'
        ? (backgroundTranscriptBanner.adapterId || t('bg.externalBadge'))
        : t('bg.cliTaskBadge');
      head.appendChild(buildEl('div', 'agy-sb-bg-transcript-title', t('bg.readonlyTranscriptTitle', { source: sourceLabel })));
      const closeBtn = buildEl('button', 'agy-sb-btn', t('action.close'));
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-action', 'dismiss-bg-transcript');
      closeBtn.addEventListener('click', () => {
        backgroundTranscriptBanner = null;
        render();
      });
      head.appendChild(closeBtn);
      bt.appendChild(head);

      if (backgroundTranscriptBanner.agentSource !== 'external') {
        if (backgroundTranscriptBanner.isRunning) {
          bt.appendChild(buildEl('div', 'agy-sb-field-hint', t('bg.cliRunningWarning')));
        }
        const cmd = `agy --resume ${backgroundTranscriptBanner.sessionId}`;
        const resumeBtn = buildEl('button', 'agy-sb-btn', t('bg.cliTakeoverBtn', { id: backgroundTranscriptBanner.sessionId }));
        resumeBtn.type = 'button';
        resumeBtn.setAttribute('data-action', 'copy-cli-resume');
        resumeBtn.addEventListener('click', async () => {
          try {
            if (globalThis.navigator?.clipboard?.writeText) {
              await globalThis.navigator.clipboard.writeText(cmd);
            }
          } catch {}
          toastBanner = { tone: 'info', text: t('bg.copiedResumeCmd', { cmd }) };
          render();
        });
        bt.appendChild(resumeBtn);
      }

      if (backgroundTranscriptBanner.handoff?.summary) {
        const ho = buildEl('div', 'agy-sb-bg-handoff');
        ho.textContent = `${t('bg.handoffTitle')}: ${backgroundTranscriptBanner.handoff.summary}`;
        bt.appendChild(ho);
      }

      const list = buildEl('div', 'agy-sb-bg-transcript-list');
      const msgs = Array.isArray(backgroundTranscriptBanner.messages) ? backgroundTranscriptBanner.messages : [];
      if (msgs.length === 0) {
        list.appendChild(buildEl('div', 'agy-sb-empty', t('bg.transcriptEmpty')));
      } else {
        for (const m of msgs) {
          const item = buildEl('div', 'agy-sb-bg-msg', String(m.text || ''));
          item.setAttribute('data-role', m.role === 'user' ? 'user' : 'assistant');
          list.appendChild(item);
        }
      }
      bt.appendChild(list);
      contentEl.appendChild(bt);
    }

    // 2. Body Tree
    const body = buildEl('div', 'agy-sb-body');
    bodyElRef = body;
    body.setAttribute('data-organize-by', settings.organizeBy === 'status' ? 'status' : 'projects');
    body.setAttribute('data-status-filter', settings.statusFilter || 'all');
    if (isDragging && dragState) {
      syncBodyDragAttributes(dragState);
    }
    body.addEventListener('click', (e) => {
      if (e?.target === body && openMenuKey) {
        dismissOpenMenusInDom();
      }
    });
    body.addEventListener('scroll', () => {
      if (openMenuKey) dismissOpenMenusInDom();
    }, { passive: true });

    const classifySessionStatusBucket = (s) => {
      if (s?.needsAttention) return 'waiting';
      if (isSessionRunningLike(s)) return 'running';
      if (s?.unread) return 'unread';
      return 'idle';
    };

    const q = searchQuery.trim().toLowerCase();
    const searchFilteredSessions = q
      ? orgState.sessions.filter((s) => {
          const hay = `${s.title || ''} ${s.summary || ''} ${s.agentName || ''} ${s.projectName || ''} ${s.worktreeBranch || ''} ${s.worktreePath || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : orgState.sessions;

    const activeStatusFilter = settings.statusFilter || 'all';
    const filteredSessions = activeStatusFilter === 'all'
      ? searchFilteredSessions
      : searchFilteredSessions.filter((s) => s.archived || classifySessionStatusBucket(s) === activeStatusFilter);

    const sessionsByProj = new Map();
    const sessionsByGroup = new Map();
    const knownGroupIds = new Set(orgState.groups.map((g) => g.id));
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
      } else if (s.groupId && knownGroupIds.has(s.groupId)) {
        if (!sessionsByGroup.has(s.groupId)) sessionsByGroup.set(s.groupId, []);
        sessionsByGroup.get(s.groupId).push(s);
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
          const wtMatch = Array.isArray(p.worktrees) && p.worktrees.some((w) => `${w.customName || ''} ${w.branch || ''} ${w.path || ''}`.toLowerCase().includes(q));
          const hasMatchedSessions = (sessionsByProj.get(p.id) || []).length > 0;
          return projMatch || wtMatch || hasMatchedSessions;
        })
      : orgState.projects;

    const activeProjects = filteredProjects.filter((p) => !p.archived);
    const archivedProjectsList = filteredProjects.filter((p) => Boolean(p.archived));
    const archivedWorktreesList = [];
    for (const p of filteredProjects) {
      if (p.archived || !Array.isArray(p.worktrees)) continue;
      for (const wt of p.worktrees) {
        if (!wt?.archived) continue;
        if (q) {
          const projMatch = `${p.name || ''} ${p.rootPath || ''}`.toLowerCase().includes(q);
          const wtMatch = `${wt.customName || ''} ${wt.branch || ''} ${wt.displayLabel || ''} ${wt.path || ''}`.toLowerCase().includes(q);
          const wtSessMatch = (sessionsByProj.get(p.id) || []).some((s) => s.worktreeId === wt.worktreeId);
          if (!projMatch && !wtMatch && !wtSessMatch) continue;
        }
        archivedWorktreesList.push({ proj: p, wt });
      }
    }

    const filteredProjByGroup = new Set(activeProjects.map((p) => p.groupId).filter(Boolean));
    const visibleGroups = q
      ? orgState.groups.filter((g) => groupNameMatchedIds.has(g.id) || filteredProjByGroup.has(g.id) || (sessionsByGroup.get(g.id) || []).length > 0)
      : orgState.groups;

    const shortcutCounter = { count: 0 };

    const projLatestMsMap = new Map();
    for (const p of activeProjects) {
      const pSessions = sessionsByProj.get(p.id) || [];
      let maxMs = 0;
      for (const s of pSessions) {
        const sms = getLatestReplyMs(s);
        if (sms > maxMs) maxMs = sms;
      }
      if (maxMs === 0 && pSessions.length === 0) {
        maxMs = parseIsoMs(p.lastModifiedTime);
      }
      projLatestMsMap.set(p.id, maxMs);
    }

    const groupLatestMsMap = new Map();
    for (const g of visibleGroups) {
      let maxMs = 0;
      for (const s of (sessionsByGroup.get(g.id) || [])) {
        const sms = getLatestReplyMs(s);
        if (sms > maxMs) maxMs = sms;
      }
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

    if (settings.organizeBy === 'status') {
      const statusBuckets = {
        unread: [],
        waiting: [],
        running: [],
        idle: []
      };
      for (const s of filteredSessions) {
        if (s.archived) continue;
        const bucket = classifySessionStatusBucket(s);
        statusBuckets[bucket].push(s);
      }
      const statusDefs = [
        { key: 'unread', label: t('statusGroup.unread') },
        { key: 'waiting', label: t('statusGroup.waiting') },
        { key: 'running', label: t('statusGroup.running') },
        { key: 'idle', label: t('statusGroup.idle') }
      ];
      let renderedAnyStatus = false;
      for (const def of statusDefs) {
        const list = statusBuckets[def.key] || [];
        if (list.length === 0) continue;
        renderedAnyStatus = true;
        const sec = buildEl('div', 'agy-sb-status-group');
        sec.setAttribute('data-section', `status-group-${def.key}`);
        const head = buildEl('div', 'agy-sb-status-group-header');
        head.appendChild(buildEl('span', '', def.label));
        head.appendChild(buildEl('span', 'agy-sb-count', String(list.length)));
        sec.appendChild(head);
        const sorted = [...list].sort((a, b) => getLatestReplyMs(b) - getLatestReplyMs(a));
        for (const s of sorted) {
          sec.appendChild(renderSessionRow(s, `__status_${def.key}__`, 0, shortcutCounter));
        }
        body.appendChild(sec);
      }
      if (!renderedAnyStatus && pinnedGlobalSessions.length === 0) {
        body.appendChild(buildEl('div', 'agy-sb-empty', t('statusGroup.empty')));
      }
      contentEl.appendChild(body);
      if (prevScrollTop > 0) {
        body.scrollTop = prevScrollTop;
      }
      return;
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
      body.appendChild(renderGroupNode(g, activeProjects, sessionsByProj, shortcutCounter, sortProjectsForView, sortSessionsForView, sessionsByGroup.get(g.id) || []));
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
    const standaloneDraft = (draftSession && !draftSession.projectId && !draftSession.groupId && !draftSession.worktreeId && !draftSession.worktreePath)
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

    // 2f. Fixed "已归档" project & worktree group at the bottom after ungrouped/standalone
    const archivedSec = buildEl('div', 'agy-sb-archived-section');
    archivedSec.setAttribute('data-section', 'archived-projects');
    const totalArchivedItems = archivedProjectsList.length + archivedWorktreesList.length;
    const archivedExpanded = q ? totalArchivedItems > 0 : archivedProjectsExpanded;
    const archHeaderRow = buildEl('div', `agy-sb-row agy-sb-archived-header ${indentClassForDepth(0)}`);
    archHeaderRow.setAttribute('data-node-type', 'archived-group');
    archHeaderRow.setAttribute('data-action', 'toggle-archived-projects');
    archHeaderRow.setAttribute('data-expanded', archivedExpanded ? 'true' : 'false');
    archHeaderRow.setAttribute('data-depth', '0');
    archHeaderRow.appendChild(buildCaretEl(archivedExpanded));
    archHeaderRow.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_ARCHIVE_SVG));
    archHeaderRow.appendChild(buildEl('span', 'agy-sb-label', t('section.archived')));
    const archMeta = buildEl('span', 'agy-sb-meta');
    const archProjCountEl = buildEl('span', 'agy-sb-count', String(totalArchivedItems));
    if (pulseArchivedProjectsCount) {
      archProjCountEl.setAttribute('data-archive-pulse', 'true');
    }
    archMeta.appendChild(archProjCountEl);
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
      if (totalArchivedItems === 0) {
        const emptyArchEl = buildEl('div', 'agy-sb-empty', t('empty.archivedItems'));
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
        for (const item of archivedWorktreesList) {
          const { proj: ownerProj, wt } = item;
          const wtWrap = buildEl('div', 'agy-sb-worktree-wrap');
          wtWrap.setAttribute('data-worktree-id', wt.worktreeId);
          wtWrap.setAttribute('data-project-id', ownerProj.id);
          wtWrap.setAttribute('data-depth', '1');
          const row = buildEl('div', `agy-sb-row agy-sb-archived-wt-row ${indentClassForDepth(1)}`);
          row.setAttribute('data-node-type', 'archived-worktree');
          row.setAttribute('data-worktree-id', wt.worktreeId);
          row.setAttribute('data-project-id', ownerProj.id);
          row.setAttribute('data-depth', '1');
          row.setAttribute('data-menu-open', openMenuKey === `arch-wt:${wt.worktreeId}` ? 'true' : 'false');
          row.appendChild(buildIconEl('span', 'agy-sb-node-icon', ICON_WORKTREE_SVG));
          const archWtDisp = resolveWorktreeRowDisplay(wt);
          const wtPrimaryBranch = archWtDisp.primaryLabel || wt.worktreeId;
          const wtSubpathText = archWtDisp.secondaryText;
          const stack = buildEl('div', 'agy-sb-wt-stack');
          const titleLine = buildEl('div', 'agy-sb-wt-title-line');
          const branchEl = buildEl('span', 'agy-sb-wt-branch', wtPrimaryBranch);
          branchEl.setAttribute('data-role', 'worktree-branch');
          branchEl.setAttribute('title', wt.path || wtPrimaryBranch);
          titleLine.appendChild(branchEl);
          const projNameLabel = ownerProj.name || ownerProj.rootPath || ownerProj.id;
          if (projNameLabel) {
            const projBadge = buildEl('span', 'agy-sb-tag agy-sb-archived-wt-proj', projNameLabel);
            projBadge.setAttribute('data-role', 'archived-worktree-project');
            projBadge.setAttribute('title', projNameLabel);
            titleLine.appendChild(projBadge);
          }
          stack.appendChild(titleLine);
          if (settings.showWorktreePathHint && wtSubpathText) {
            const subEl = buildEl('span', 'agy-sb-wt-subpath', wtSubpathText);
            subEl.setAttribute('title', wt.path || wtSubpathText);
            stack.appendChild(subEl);
          }
          row.appendChild(stack);
          const wtMeta = buildEl('span', 'agy-sb-meta');
          const wtActions = buildEl('span', 'agy-sb-row-actions');
          const restoreBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_ARCHIVE_SVG);
          restoreBtn.type = 'button';
          restoreBtn.setAttribute('data-action', 'unarchive-worktree');
          restoreBtn.setAttribute('title', t('action.unarchiveWorktree'));
          restoreBtn.setAttribute('aria-label', t('action.unarchiveWorktree'));
          restoreBtn.addEventListener('click', (e) => {
            e?.stopPropagation?.();
            openMenuKey = null;
            void archiveWorktreeAction(ownerProj, wt, false);
          });
          wtActions.appendChild(restoreBtn);
          const archWtMenuKey = `arch-wt:${wt.worktreeId}`;
          row.setAttribute('data-menu-open', openMenuKey === archWtMenuKey ? 'true' : 'false');
          const archWtMenuBtn = buildIconEl('button', 'agy-sb-icon-btn', ICON_MORE_SVG);
          archWtMenuBtn.type = 'button';
          archWtMenuBtn.setAttribute('data-action', 'archived-worktree-menu');
          archWtMenuBtn.setAttribute('aria-haspopup', 'menu');
          archWtMenuBtn.setAttribute('aria-expanded', openMenuKey === archWtMenuKey ? 'true' : 'false');
          archWtMenuBtn.setAttribute('aria-label', t('aria.worktreeActions'));
          archWtMenuBtn.setAttribute('title', t('aria.worktreeActions'));
          const buildArchivedWorktreeMenu = () => {
            const menu = buildEl('div', 'agy-sb-menu');
            menu.setAttribute('data-depth', '1');
            menu.appendChild(buildMenuItemEl({
              label: t('action.unarchiveWorktree'),
              iconSvg: ICON_ARCHIVE_SVG,
              action: 'unarchive-worktree',
              onClick: () => {
                dismissOpenMenusInDom();
                void archiveWorktreeAction(ownerProj, wt, false);
              }
            }));
            return menu;
          };
          archWtMenuBtn.addEventListener('click', (e) => {
            e?.stopPropagation?.();
            const willOpen = openMenuKey !== archWtMenuKey;
            dismissOpenMenusInDom();
            if (willOpen) {
              openFlyoutMenu({
                menuKey: archWtMenuKey,
                menuType: 'archived-worktree',
                anchorEl: archWtMenuBtn,
                rowEl: row,
                depth: 1,
                buildMenu: buildArchivedWorktreeMenu
              });
            }
          });
          wtActions.appendChild(archWtMenuBtn);
          wtMeta.appendChild(wtActions);
          row.appendChild(wtMeta);
          wtWrap.appendChild(row);
          if (openMenuKey === archWtMenuKey) {
            pendingRenderMenuSpec = {
              menuKey: archWtMenuKey,
              menuType: 'archived-worktree',
              anchorEl: archWtMenuBtn,
              rowEl: row,
              depth: 1,
              buildMenu: buildArchivedWorktreeMenu
            };
          }
          archivedSec.appendChild(wtWrap);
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
      && archivedWorktreesList.length === 0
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
      if (pulseArchivedSessionsCount) {
        archBtn.setAttribute('data-archive-pulse', 'true');
      }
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
    if (openMenuKey) {
      if (pendingRenderMenuSpec) {
        const spec = pendingRenderMenuSpec;
        pendingRenderMenuSpec = null;
        openFlyoutMenu({ ...spec, preserveSubmenu: true });
      } else {
        dismissOpenMenusInDom();
      }
    }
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

      navEl = buildNavSection();
      shellEl.appendChild(navEl);

      contentEl = doc.createElement('div');
      contentEl.className = 'agy-sb-content';
      shellEl.appendChild(contentEl);

      footerEl = buildFooter();
      shellEl.appendChild(footerEl);
    }

    if (hostContainerEl.parentElement !== rootEl) {
      rootEl.appendChild(hostContainerEl);
    }
    ensureNativeToggleHost(rootEl);

    if (rootChildObserver) {
      try { rootChildObserver.disconnect(); } catch {}
      rootChildObserver = null;
    }
    if (typeof stopRootDomSub === 'function') {
      try { stopRootDomSub(); } catch {}
      stopRootDomSub = null;
    }
    if (nativeSubtreeObserver) {
      try { nativeSubtreeObserver.disconnect(); } catch {}
      nativeSubtreeObserver = null;
    }
    const syncRootChildLayout = () => {
      if (disposed || !sidebarRootEl) return;
      const showEnhanced = Boolean(sidebarRootEl && settings.viewMode === 'enhanced' && healthStatus !== 'degraded');
      syncNativeHeaderSpacer(sidebarRootEl, showEnhanced);
      if (!showEnhanced && settings.viewMode === 'native') {
        syncNativeTogglePosition();
      }
    };
    const useHostSharedDom = Boolean(
      typeof ctx?.events?.on === 'function'
      && doc?.documentElement?.getAttribute?.('data-agy-shared-dom-signal') === '1'
    );
    if (useHostSharedDom) {
      stopRootDomSub = ctx.events.on('host:dom-mutated@1', (/** @type {any} */ info) => {
        if (info?.structural) syncRootChildLayout();
        if (syncSideQuestionState()) render();
      });
    }
    const ObserverCtor = globalThis.MutationObserver || win?.MutationObserver;
    if (typeof ObserverCtor === 'function') {
      if (!useHostSharedDom) {
        rootChildObserver = new ObserverCtor(syncRootChildLayout);
        try { rootChildObserver.observe(rootEl, { childList: true }); } catch {}
      }

      nativeSubtreeObserver = new ObserverCtor((mutations) => {
        if (disposed || !sidebarRootEl || settings.viewMode !== 'enhanced' || isDragging) return;
        const isNativeMutation = Array.isArray(mutations) && mutations.some((m) => {
          const target = m?.target;
          if (!target) return false;
          if (target === hostContainerEl || target === nativeToggleHostEl) return false;
          if (hostContainerEl?.contains?.(target) || nativeToggleHostEl?.contains?.(target)) return false;
          if (target === sidebarRootEl && m.type === 'attributes') return false;
          if (target === sidebarRootEl && m.type === 'childList') {
            const nodes = [...Array.from(m.addedNodes || []), ...Array.from(m.removedNodes || [])];
            if (nodes.length > 0 && nodes.every((n) => n === hostContainerEl || n === nativeToggleHostEl)) {
              return false;
            }
          }
          return true;
        });
        if (!isNativeMutation) return;
        if (nativeMutationTimer) {
          clearTimeout(nativeMutationTimer);
        }
        nativeMutationTimer = setTimeout(() => {
          nativeMutationTimer = null;
          if (!disposed && sidebarRootEl && settings.viewMode === 'enhanced' && !isDragging) {
            void refreshBootstrap({ skipWorktrees: true, followUp: true });
          }
        }, NATIVE_MUTATION_DEBOUNCE_MS);
        nativeMutationTimer.unref?.();
      });
      try {
        nativeSubtreeObserver.observe(rootEl, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['class', 'data-state', 'data-status', 'aria-busy', 'aria-label']
        });
      } catch {}
    }

    setHealth('ok', null);
    syncTopInset();
    syncFontSize();
    syncNativeTogglePosition();
    applyVisibilityMode();
    syncConversationActionVisibility();
    syncSideQuestionState();
    applyMeasuredFooterHeight();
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

  function syncFontSize() {
    if (!hostContainerEl?.style?.setProperty) return;
    hostContainerEl.style.setProperty('--agy-sb-font-size', `${normalizeFontSize(settings.fontSize)}px`);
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

  // Fire-and-forget settings.open: the host rejects in-flight xworld requests
  // when the plugin is disposed, so the returned promise must be observed or
  // the rejection surfaces as an unhandledRejection after unload.
  function openSidebarPluginSettings() {
    try {
      const pending = ctx?.settings?.open?.({ tab: 'plugins', pluginId: 'agy-daddy.sidebar' });
      if (pending && typeof pending.catch === 'function') {
        void pending.catch(() => {});
      }
    } catch {}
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
    if (customizePopoverOpen) syncCustomizePopover();
    if (activeModal) renderModal({ autoFocus: false });
    if (draftSession) renderDraftTargetBar();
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
        let includeCliChanged = false;
        let showWorktreeSwarmChanged = false;
        let includeCliTrustedProjectsChanged = false;
        if (nextVals.viewMode === 'enhanced' || nextVals.viewMode === 'native') {
          settings.viewMode = nextVals.viewMode;
        }
        if (nextVals.organizeBy === 'projects' || nextVals.organizeBy === 'status') {
          settings.organizeBy = nextVals.organizeBy;
          syncCustomizeFilterIndicator();
        }
        if (['all', 'unread', 'running', 'waiting', 'idle'].includes(String(nextVals.statusFilter))) {
          settings.statusFilter = nextVals.statusFilter;
          syncCustomizeFilterIndicator();
        }
        if (typeof nextVals.worktreeExposureEnabled === 'boolean') {
          settings.worktreeExposureEnabled = nextVals.worktreeExposureEnabled;
        }
        if (['all', 'active', 'off'].includes(String(nextVals.worktreeExposureMode || '').toLowerCase())) {
          settings.worktreeExposureMode = String(nextVals.worktreeExposureMode).toLowerCase();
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
        if (typeof nextVals.includeCliSessions === 'boolean') {
          includeCliChanged = settings.includeCliSessions !== nextVals.includeCliSessions;
          settings.includeCliSessions = nextVals.includeCliSessions;
        }
        if (typeof nextVals.showWorktreeSwarmWorkers === 'boolean') {
          showWorktreeSwarmChanged = settings.showWorktreeSwarmWorkers !== nextVals.showWorktreeSwarmWorkers;
          settings.showWorktreeSwarmWorkers = nextVals.showWorktreeSwarmWorkers;
        }
        if (typeof nextVals.autoNameWorktrees === 'boolean') {
          const autoNameEnabledNow = !settings.autoNameWorktrees && nextVals.autoNameWorktrees;
          settings.autoNameWorktrees = nextVals.autoNameWorktrees;
          if (autoNameEnabledNow && !disposed) {
            if (autoNameSyncTimer) clearTimeout(autoNameSyncTimer);
            autoNameSyncTimer = setTimeout(() => {
              autoNameSyncTimer = null;
              if (!disposed) void refreshBootstrap({ orgOnly: true, followUp: true });
            }, 250);
          }
        }
        if (typeof nextVals.includeCliTrustedProjects === 'boolean') {
          includeCliTrustedProjectsChanged = settings.includeCliTrustedProjects !== nextVals.includeCliTrustedProjects;
          settings.includeCliTrustedProjects = nextVals.includeCliTrustedProjects;
        }
        for (const listKey of ['cliTrustedProjectsAllowlist', 'cliTrustedProjectsBlocklist']) {
          if (Array.isArray(nextVals[listKey]) || typeof nextVals[listKey] === 'string') {
            const nextList = normalizePathFilterList(nextVals[listKey]);
            if (!sameStringList(settings[listKey], nextList)) {
              settings[listKey] = nextList;
              includeCliTrustedProjectsChanged = true;
            }
          }
        }
        if (typeof nextVals.fontSize === 'number') {
          settings.fontSize = normalizeFontSize(nextVals.fontSize);
          syncFontSize();
        }
        if (autoExpandChanged || settings.autoExpandActiveWorktree) {
          syncAutoExpandActiveWorktree({ force: autoExpandChanged && settings.autoExpandActiveWorktree });
        }
        if (typeof nextVals.worktreeBasePath === 'string') {
          settings.worktreeBasePath = nextVals.worktreeBasePath.trim();
        }
        if (typeof nextVals.enableSideQuestionUnread === 'boolean') {
          settings.enableSideQuestionUnread = nextVals.enableSideQuestionUnread;
          syncSideQuestionState();
        }
        if (typeof nextVals.showConversationArchiveButton === 'boolean') {
          settings.showConversationArchiveButton = nextVals.showConversationArchiveButton;
        }
        if (typeof nextVals.showConversationPinButton === 'boolean') {
          settings.showConversationPinButton = nextVals.showConversationPinButton;
        }
        syncConversationActionVisibility();
        applyVisibilityMode();
        if (healthStatus !== 'probing') {
          setHealth(healthStatus, healthReason);
        }
        render();
        if (includeCliChanged || showWorktreeSwarmChanged || includeCliTrustedProjectsChanged) {
          bootstrapSettingsEpoch += 1;
          void refreshBootstrap({ force: true, skipWorktrees: false });
        }
      }
    }));
  }

  // Refresh relative timestamps every 15s without tearing down DOM or hover states
  const timeTickTimer = setInterval(() => {
    if (!disposed && !isDragging && hostContainerEl && !hostContainerEl.hidden) {
      refreshRelativeTimeLabels();
    }
  }, 15_000);
  /** @type {any} */ (timeTickTimer).unref?.();
  disposers.push(() => {
    if (autoNameSyncTimer) {
      clearTimeout(autoNameSyncTimer);
      autoNameSyncTimer = null;
    }
    if (wtDiscoverySyncTimer) {
      clearTimeout(wtDiscoverySyncTimer);
      wtDiscoverySyncTimer = null;
    }
  });
  disposers.push(() => clearInterval(timeTickTimer));

  if (ctx?.events?.on) {
    disposers.push(ctx.events.on('sidebar:view-mode-changed@1', (/** @type {any} */ payload) => {
      if (payload?.viewMode === 'enhanced' || payload?.viewMode === 'native') {
        settings.viewMode = payload.viewMode;
        applyVisibilityMode();
        if (healthStatus !== 'probing') {
          setHealth(healthStatus, healthReason);
        }
        render();
      }
    }));
    disposers.push(ctx.events.on('sidebar:org-updated@1', (/** @type {any} */ payload) => {
      const incomingRev = Number(payload?.revision || 0);
      const forceSessionSync = Boolean(payload?.forceSessionSync);
      const isExternal = Boolean(payload?.external);
      if (!forceSessionSync && incomingRev > 0 && incomingRev <= orgState.revision) {
        return;
      }
      if (hasActiveExitAnimations() || optimisticArchiveProjects.size > 0 || optimisticArchiveSessions.size > 0) {
        if (incomingRev > deferredOrgSyncMaxRev) {
          deferredOrgSyncMaxRev = incomingRev;
        }
        return;
      }
      if (isExternal || forceSessionSync) {
        void refreshBootstrap({ skipWorktrees: true, force: true });
      } else {
        void refreshBootstrap({ orgOnly: true, followUp: true });
      }
    }));
    disposers.push(ctx.events.on('sidebar:worktree-updated@1', () => {
      void refreshBootstrap({ followUp: true });
    }));
    disposers.push(ctx.events.on('sidebar:open-create-group@1', () => {
      openNewGroupModal();
    }));
    disposers.push(ctx.events.on('sidebar:remote-project-job@1', (job) => {
      applyRemoteJobUpdate(job);
    }));
  }

  const applyChatNavSettings = (next) => {
    if (next && typeof next.enableCmdHoldConvBadges === 'boolean') {
      cmdHoldConvBadgesEnabled = next.enableCmdHoldConvBadges;
      if (!cmdHoldConvBadgesEnabled && showShortcutBadges) {
        showShortcutBadges = false;
        render();
      }
    }
  };
  if (typeof ctx?.events?.on === 'function') {
    disposers.push(ctx.events.on('chat-nav:settings-changed@1', applyChatNavSettings));
  }
  if (typeof ctx?.services?.call === 'function') {
    try {
      const maybeRes = ctx.services.call('chat-nav', 'getSettings', []);
      if (maybeRes && typeof maybeRes.then === 'function') {
        maybeRes.then(applyChatNavSettings).catch(() => {});
      } else {
        applyChatNavSettings(maybeRes);
      }
    } catch {}
  }

  // Coexist with agy-daddy-plugin-chat-nav Meta / ⌘1~⌘9 badges without intercepting keydown
  const onKeyDown = (e) => {
    if (!e || disposed) return;
    if (activeModal) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault?.();
        e.stopPropagation?.();
        e.stopImmediatePropagation?.();
        closeModal();
      }
      return;
    }
    if (e._agyMenuHandled) return;
    if (e.key === 'Escape' && (openMenuKey || inlineDialog)) {
      if (openMenuKey) dismissOpenMenusInDom({ restoreFocus: true });
      if (inlineDialog) {
        inlineDialog = null;
        render();
      }
      return;
    }
    if ((e.key === 'Meta' || (e.metaKey && !e.key)) && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      if (!cmdHoldConvBadgesEnabled) return;
      if (!showShortcutBadges && settings.viewMode === 'enhanced' && healthStatus !== 'degraded') {
        showShortcutBadges = true;
        render();
      }
    }
  };
  const onKeyUp = (e) => {
    if (!e || disposed) return;
    if (activeModal) return;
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

  // Passive composer edit/submit tracker so new-conversation drafts only keep genuine unsent text
  let passiveBoundEditor = null;
  let passiveBoundSendBtn = null;
  const isEventInsideComposerEditor = (ev) => {
    const editor = getComposerEditorEl();
    if (!editor || !ev) return false;
    return !ev.target || ev.target === editor || Boolean(editor.contains?.(ev.target));
  };
  const onPassiveComposerEdit = (ev) => {
    if (disposed || isProgrammaticComposerMutate) return;
    if (!isEventInsideComposerEditor(ev)) return;
    const editor = getComposerEditorEl();
    const curText = readNormalizedComposerText(editor);
    if (curText) {
      const inputType = String(ev?.inputType || '');
      const isDeleteEvent = inputType.startsWith('delete');
      const matchesRecentSubmit = Boolean(
        lastSubmittedComposerText
        && curText === lastSubmittedComposerText
        && (Date.now() - lastSubmittedAtMs < 2000 || isDeleteEvent || !hasUnsentComposerEdit)
      );
      if (matchesRecentSubmit) {
        return;
      }
      clearComposerGuardTimers();
      hasUnsentComposerEdit = true;
      if (lastSubmittedComposerText && curText !== lastSubmittedComposerText) {
        lastSubmittedComposerText = '';
      }
    } else {
      hasUnsentComposerEdit = false;
    }
  };
  const scheduleFastStatusAfterSubmit = () => {
    recentSubmitFastSyncUntil = Date.now() + RECENT_SUBMIT_FAST_SYNC_MS;
    scheduleSessionSyncPoll();
    if (composerSubmitSyncTimer) {
      clearTimeout(composerSubmitSyncTimer);
    }
    composerSubmitSyncTimer = setTimeout(() => {
      composerSubmitSyncTimer = null;
      if (!disposed && sidebarRootEl && settings.viewMode === 'enhanced' && !isDragging) {
        void refreshBootstrap({ skipWorktrees: true, followUp: true });
      }
    }, 250);
    composerSubmitSyncTimer.unref?.();
  };

  const isComposerAssistantBusy = () => {
    try {
      if (typeof ctx?.hostDom?.isAssistantBusy === 'function' && ctx.hostDom.isAssistantBusy()) {
        return true;
      }
    } catch {}
    const cancelBtn = /** @type {HTMLButtonElement | null} */ (doc?.querySelector?.('.surface-composer [data-testid="input-cancel-button"], [data-testid="input-cancel-button"]'));
    return Boolean(cancelBtn && !cancelBtn.disabled);
  };

  const checkComposerBusyTransition = () => {
    if (disposed) return;
    const nowBusy = isComposerAssistantBusy();
    if (nowBusy === lastComposerBusy) return;
    lastComposerBusy = nowBusy;
    if (nowBusy) {
      recentSubmitFastSyncUntil = Math.max(recentSubmitFastSyncUntil, Date.now() + RECENT_SUBMIT_FAST_SYNC_MS);
      scheduleSessionSyncPoll();
    } else {
      scheduleSessionSyncPoll();
    }
    if (composerBusySyncTimer) {
      clearTimeout(composerBusySyncTimer);
    }
    composerBusySyncTimer = setTimeout(() => {
      composerBusySyncTimer = null;
      if (!disposed && sidebarRootEl && settings.viewMode === 'enhanced' && !isDragging) {
        void refreshBootstrap({ skipWorktrees: true, followUp: true });
      }
    }, nowBusy ? 120 : COMPOSER_BUSY_SETTLE_MS);
    composerBusySyncTimer.unref?.();
  };

  const onPassiveComposerKeyDown = (ev) => {
    if (disposed || draftSession || !ev) return;
    if (ev.key !== 'Enter' || ev.shiftKey || ev.altKey || ev.isComposing) return;
    if (!isEventInsideComposerEditor(ev)) return;
    const curText = readNormalizedComposerText(getComposerEditorEl());
    if (curText) {
      recordSubmittedComposerText(curText);
      scheduleFastStatusAfterSubmit();
    }
  };
  const onPassiveSendBtnClick = (ev) => {
    if (disposed || draftSession) return;
    const sendBtn = getComposerSendButtonEl();
    if (!sendBtn) return;
    if (!ev || !ev.target || ev.target === sendBtn || Boolean(sendBtn.contains?.(ev.target))) {
      const curText = readNormalizedComposerText(getComposerEditorEl());
      if (curText) {
        recordSubmittedComposerText(curText);
        scheduleFastStatusAfterSubmit();
      }
    }
  };
  const syncPassiveComposerBindings = () => {
    if (disposed) return;
    const nextEditor = getComposerEditorEl();
    if (nextEditor !== passiveBoundEditor) {
      if (passiveBoundEditor?.removeEventListener) {
        passiveBoundEditor.removeEventListener('input', onPassiveComposerEdit, true);
        passiveBoundEditor.removeEventListener('paste', onPassiveComposerEdit, true);
        passiveBoundEditor.removeEventListener('compositionend', onPassiveComposerEdit, true);
        passiveBoundEditor.removeEventListener('keydown', onPassiveComposerKeyDown, true);
      }
      passiveBoundEditor = nextEditor;
      if (passiveBoundEditor?.addEventListener) {
        passiveBoundEditor.addEventListener('input', onPassiveComposerEdit, true);
        passiveBoundEditor.addEventListener('paste', onPassiveComposerEdit, true);
        passiveBoundEditor.addEventListener('compositionend', onPassiveComposerEdit, true);
        passiveBoundEditor.addEventListener('keydown', onPassiveComposerKeyDown, true);
      }
    }
    const nextSendBtn = getComposerSendButtonEl();
    if (nextSendBtn !== passiveBoundSendBtn) {
      if (passiveBoundSendBtn?.removeEventListener) {
        passiveBoundSendBtn.removeEventListener('pointerdown', onPassiveSendBtnClick, true);
        passiveBoundSendBtn.removeEventListener('mousedown', onPassiveSendBtnClick, true);
        passiveBoundSendBtn.removeEventListener('click', onPassiveSendBtnClick, true);
      }
      passiveBoundSendBtn = nextSendBtn;
      if (passiveBoundSendBtn?.addEventListener) {
        passiveBoundSendBtn.addEventListener('pointerdown', onPassiveSendBtnClick, true);
        passiveBoundSendBtn.addEventListener('mousedown', onPassiveSendBtnClick, true);
        passiveBoundSendBtn.addEventListener('click', onPassiveSendBtnClick, true);
      }
    }
    const nextComposerRoot = ctx?.anchors?.query?.('composer.root')
      || doc?.querySelector?.('.surface-composer, [data-testid="agent-input-box"]')
      || nextSendBtn?.parentElement
      || null;
    if (nextComposerRoot !== observedComposerRoot) {
      if (composerBusyObserver) {
        try { composerBusyObserver.disconnect(); } catch {}
        composerBusyObserver = null;
      }
      observedComposerRoot = nextComposerRoot;
      lastComposerBusy = isComposerAssistantBusy();
      const ObserverCtor = globalThis.MutationObserver || win?.MutationObserver;
      if (observedComposerRoot && typeof ObserverCtor === 'function') {
        composerBusyObserver = new ObserverCtor(() => {
          checkComposerBusyTransition();
        });
        try {
          composerBusyObserver.observe(observedComposerRoot, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['disabled', 'data-testid']
          });
        } catch {}
      }
    } else {
      checkComposerBusyTransition();
    }
  };
  syncPassiveComposerBindings();
  if (ctx?.anchors?.observe) {
    disposers.push(ctx.anchors.observe('composer.root', () => syncPassiveComposerBindings()));
    disposers.push(ctx.anchors.observe('composer.editor', () => syncPassiveComposerBindings()));
    disposers.push(ctx.anchors.observe('composer.sendButton', () => syncPassiveComposerBindings()));
  }
  disposers.push(() => {
    if (passiveBoundEditor?.removeEventListener) {
      passiveBoundEditor.removeEventListener('input', onPassiveComposerEdit, true);
      passiveBoundEditor.removeEventListener('paste', onPassiveComposerEdit, true);
      passiveBoundEditor.removeEventListener('compositionend', onPassiveComposerEdit, true);
      passiveBoundEditor.removeEventListener('keydown', onPassiveComposerKeyDown, true);
    }
    if (passiveBoundSendBtn?.removeEventListener) {
      passiveBoundSendBtn.removeEventListener('pointerdown', onPassiveSendBtnClick, true);
      passiveBoundSendBtn.removeEventListener('mousedown', onPassiveSendBtnClick, true);
      passiveBoundSendBtn.removeEventListener('click', onPassiveSendBtnClick, true);
    }
    passiveBoundEditor = null;
    passiveBoundSendBtn = null;
  });
  const onVisibilityOrFocusRefresh = () => {
    if (disposed || !sidebarRootEl || settings.viewMode !== 'enhanced' || isDragging) return;
    if (doc?.visibilityState === 'hidden') return;
    if (Date.now() - lastBootstrapAt >= 1200) {
      void refreshBootstrap({ skipWorktrees: true, followUp: true });
    }
  };

  if (doc?.addEventListener) {
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('keyup', onKeyUp, true);
    doc.addEventListener('input', onPassiveComposerEdit, true);
    doc.addEventListener('paste', onPassiveComposerEdit, true);
    doc.addEventListener('compositionend', onPassiveComposerEdit, true);
    doc.addEventListener('keydown', onPassiveComposerKeyDown, true);
    doc.addEventListener('pointerdown', onPassiveSendBtnClick, true);
    doc.addEventListener('mousedown', onPassiveSendBtnClick, true);
    doc.addEventListener('click', onPassiveSendBtnClick, true);
    doc.addEventListener('visibilitychange', onVisibilityOrFocusRefresh);
    disposers.push(() => {
      doc.removeEventListener?.('keydown', onKeyDown, true);
      doc.removeEventListener?.('keyup', onKeyUp, true);
      doc.removeEventListener?.('input', onPassiveComposerEdit, true);
      doc.removeEventListener?.('paste', onPassiveComposerEdit, true);
      doc.removeEventListener?.('compositionend', onPassiveComposerEdit, true);
      doc.removeEventListener?.('keydown', onPassiveComposerKeyDown, true);
      doc.removeEventListener?.('pointerdown', onPassiveSendBtnClick, true);
      doc.removeEventListener?.('mousedown', onPassiveSendBtnClick, true);
      doc.removeEventListener?.('click', onPassiveSendBtnClick, true);
      doc.removeEventListener?.('visibilitychange', onVisibilityOrFocusRefresh);
    });
  }
  if (win?.addEventListener) {
    const onResize = () => {
      syncTopInset();
      if (settings.viewMode === 'native') {
        syncNativeTogglePosition();
        scheduleFooterGeometrySync('native');
      } else if (settings.viewMode === 'enhanced') {
        reconcileEnhancedFooterRect();
      }
    };
    win.addEventListener('blur', onBlur);
    win.addEventListener('focus', onVisibilityOrFocusRefresh);
    win.addEventListener('resize', onResize);
    disposers.push(() => {
      win.removeEventListener?.('blur', onBlur);
      win.removeEventListener?.('focus', onVisibilityOrFocusRefresh);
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
        archivedWorktrees: orgState.archivedWorktrees,
        worktreeBasePath: settings.worktreeBasePath,
        sessions: orgState.sessions,
        draftSession: draftSession ? { ...draftSession } : null,
        lastCopiedProjectName,
        lastCopiedText,
        guidanceBanner,
        inlineDialog,
        activeModal: activeModal ? { kind: activeModal.kind, tab: activeModal.tab || null } : null
      }),
      setViewMode,
      toggleViewMode,
      openCustomizations: () => openNavEntry('customizations'),
      openAutomations: () => openNavEntry('automations'),
      refresh: (opts) => refreshBootstrap(opts),
      refreshRelativeTimeLabels: (/** @type {any} */ nowMs) => refreshRelativeTimeLabels(nowMs),
      startDrag: (desc) => startDrag(desc),
      dropOnTarget: (target) => handleDropTarget(target),
      startDraftSession: (opts) => startDraftSession(opts),
      commitDraftMessage: (text, opts) => commitDraftSession(text, opts),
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
      closeModal({ force: true });
      clearComposerGuardTimers();
      clearDraftSyncTimers();
      clearAllArchiveAnimations();
      cancelFooterSyncRaf();
      unbindDraftComposerListeners();
      removeDraftTargetBar();
      draftSession = null;
      lastSubmittedComposerText = '';
      lastSubmittedAtMs = 0;
      recentSubmittedTexts.length = 0;
      hasUnsentComposerEdit = false;
      pendingTitleSessions.clear();
      clearSessionSyncPoll();
      pendingFollowUpRefresh = null;
      recentSubmitFastSyncUntil = 0;
      lastComposerBusy = false;
      if (nativeMutationTimer) {
        clearTimeout(nativeMutationTimer);
        nativeMutationTimer = null;
      }
      if (composerSubmitSyncTimer) {
        clearTimeout(composerSubmitSyncTimer);
        composerSubmitSyncTimer = null;
      }
      if (composerBusySyncTimer) {
        clearTimeout(composerBusySyncTimer);
        composerBusySyncTimer = null;
      }
      if (composerBusyObserver) {
        try { composerBusyObserver.disconnect(); } catch {}
        composerBusyObserver = null;
      }
      observedComposerRoot = null;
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
      if (typeof stopRootDomSub === 'function') {
        try { stopRootDomSub(); } catch {}
        stopRootDomSub = null;
      }
      if (nativeSubtreeObserver) {
        try { nativeSubtreeObserver.disconnect(); } catch {}
        nativeSubtreeObserver = null;
      }
      clearNativeHeaderMarker();
      clearHoverExpand();
      dismissOpenMenusInDom();
      for (const fn of disposers.splice(0).reverse()) {
        try { if (typeof fn === 'function') fn(); } catch {}
      }
      if (sidebarRootEl) {
        try { sidebarRootEl.removeAttribute?.('data-agy-sidebar-mode'); } catch {}
        try { sidebarRootEl.removeAttribute?.('data-agy-sidebar-host'); } catch {}
      }
      if (hostContainerEl) {
        try { hostContainerEl.remove?.(); } catch {}
      }
      if (nativeToggleHostEl) {
        try { nativeToggleHostEl.remove?.(); } catch {}
      }
      sidebarRootEl = null;
      hostContainerEl = null;
      shadowRoot = null;
      shellEl = null;
      headerEl = null;
      headerTitleEl = null;
      newGrpBtnEl = null;
      newProjBtnEl = null;
      customizeBtnEl = null;
      customizePopoverEl = null;
      popoverRefreshBtnEl = null;
      worktreeRefreshInFlight = false;
      searchInputEl = null;
      navEl = null;
      customizationsNavBtnEl = null;
      customizationsNavLabelEl = null;
      automationsNavBtnEl = null;
      automationsNavLabelEl = null;
      contentEl = null;
      bodyElRef = null;
      dragSourceRowEl = null;
      activeDropRowEl = null;
      footerEl = null;
      backToNativeBtnEl = null;
      enhancedNativeLabelEl = null;
      enhancedEnhancedLabelEl = null;
      settingsBtnEl = null;
      settingsBtnLabelEl = null;
      sidebarSettingsBtnEl = null;
      nativeSidebarSettingsBtnEl = null;
      nativeToggleHostEl = null;
      nativeToggleShadowRoot = null;
      enterEnhancedBtnEl = null;
      nativeNativeLabelEl = null;
      nativeEnhancedLabelEl = null;
      measuredNativeFooterHeightPx = null;
      measuredFooterPadRightPx = null;
      measuredFooterPadLeftPx = null;
      measuredFooterBtnPadLeftPx = null;
      measuredNativeControlTarget = null;
      activeNavKey = null;
    }
  };
}

function dispose() {
  if (activeInstance) {
    activeInstance.dispose();
    activeInstance = null;
  }
}

function findNativeSettingsButtonElement({
  doc = null,
  sidebarRootEl = null,
  hostContainerEl = null,
  nativeToggleHostEl = null,
  anchorEl = null
} = {}) {
  const isInsideOurHosts = (el) => Boolean(
    !el
    || el === hostContainerEl
    || el === nativeToggleHostEl
    || hostContainerEl?.contains?.(el)
    || nativeToggleHostEl?.contains?.(el)
  );

  const pickFirstOutsideHosts = (root, selector) => {
    if (!root?.querySelectorAll) return null;
    for (const el of Array.from(root.querySelectorAll(selector))) {
      if (!isInsideOurHosts(el)) return el;
    }
    return null;
  };

  const directInRoot = pickFirstOutsideHosts(sidebarRootEl, '[data-testid="settings-button"], [data-testid="open-settings-button"]');
  if (directInRoot) return directInRoot;

  if (anchorEl && !isInsideOurHosts(anchorEl) && (!sidebarRootEl?.contains || sidebarRootEl.contains(anchorEl))) {
    return anchorEl;
  }

  const byAria = pickFirstOutsideHosts(
    sidebarRootEl,
    [
      'button[aria-label="Settings"]',
      'button[aria-label="settings"]',
      'button[aria-label="Open Settings"]',
      'button[aria-label="open settings"]',
      'button[aria-label="设置"]',
      'button[aria-label="打开设置"]',
      'button[aria-label="設定"]',
      'button[aria-label="開啟設定"]',
      'button[aria-label="設定を開く"]',
      'button[aria-label="설정"]',
      'button[aria-label="설정 열기"]',
      'button[aria-label="Ajustes"]',
      'button[aria-label="Abrir ajustes"]',
      'button[aria-label="Paramètres"]',
      'button[aria-label="Ouvrir les paramètres"]',
      'button[aria-label="Einstellungen"]',
      'button[aria-label="Einstellungen öffnen"]',
      'button[aria-label="Impostazioni"]',
      'button[aria-label="Apri impostazioni"]',
      'button[aria-label="Настройки"]',
      'button[aria-label="Открыть настройки"]'
    ].join(', ')
  );
  if (byAria) return byAria;

  if (sidebarRootEl?.querySelectorAll) {
    const rootRect = sidebarRootEl.getBoundingClientRect?.();
    const labelRe = /^(设置|打开设置|Settings|Open Settings|開啟設定|設定|設定を開く|설정 열기|설정|Ajustes|Abrir ajustes|Paramètres|Ouvrir les paramètres|Einstellungen|Einstellungen öffnen|Impostazioni|Apri impostazioni|Настройки|Открыть настройки)$/i;
    let best = null;
    let bestBottom = -Infinity;
    for (const cand of Array.from(sidebarRootEl.querySelectorAll('button, [role="button"], a'))) {
      if (isInsideOurHosts(cand)) continue;
      const txt = String(cand.textContent || '').trim();
      if (!labelRe.test(txt)) continue;
      const r = cand.getBoundingClientRect?.();
      if (r && r.height > 0 && rootRect && rootRect.height > 0) {
        if (r.top >= rootRect.bottom - 120 && r.bottom <= rootRect.bottom + 8 && r.bottom >= bestBottom) {
          best = cand;
          bestBottom = r.bottom;
        }
      } else if (!best) {
        best = cand;
      }
    }
    if (best) return best;
  }

  const fallbackDoc = pickFirstOutsideHosts(doc, '[data-testid="settings-button"], [data-testid="open-settings-button"]');
  if (fallbackDoc) return fallbackDoc;
  return anchorEl && !isInsideOurHosts(anchorEl) ? anchorEl : null;
}

function computeFlyoutMenuPosition({
  triggerRect = null,
  rowRect = null,
  sidebarRect = null,
  menuWidth = 212,
  menuHeight = 240,
  viewportWidth = 1280,
  viewportHeight = 800,
  padding = 8,
  gap = 6
} = {}) {
  const vw = Math.max(240, Number(viewportWidth) || 1280);
  const vh = Math.max(200, Number(viewportHeight) || 800);
  const pad = Math.max(0, Number(padding) || 0);
  const g = Math.max(0, Number(gap) || 0);
  const mw = Math.max(120, Math.min(vw - pad * 2, Number(menuWidth) || 212));
  const maxHeight = Math.max(120, vh - pad * 2);
  const mh = Math.min(Math.max(36, Number(menuHeight) || 240), maxHeight);

  const trigRight = Number(triggerRect?.right);
  const sideRight = Number(sidebarRect?.right);
  const anchorRight = Math.max(
    Number.isFinite(trigRight) ? trigRight : 0,
    Number.isFinite(sideRight) ? sideRight : 0
  );
  const preferredLeft = anchorRight > 0 ? anchorRight + g : pad;
  let left = preferredLeft;
  let placement = 'right';
  if (preferredLeft + mw + pad > vw) {
    placement = 'inside';
    const fallbackRight = Number.isFinite(trigRight) && trigRight > 0 ? trigRight : vw - pad;
    left = Math.max(pad, Math.min(fallbackRight - mw, vw - mw - pad));
  }

  const anchorTop = Number.isFinite(Number(rowRect?.top))
    ? Number(rowRect.top)
    : (Number.isFinite(Number(triggerRect?.top)) ? Number(triggerRect.top) : pad + 4);
  const rawTop = anchorTop - 4;
  let top = Math.max(pad, rawTop);
  if (top + mh + pad > vh) {
    top = Math.max(pad, vh - mh - pad);
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight: Math.round(maxHeight),
    placement
  };
}

function computeSubmenuFlyoutPosition({
  parentMenuRect = null,
  triggerRect = null,
  submenuWidth = 196,
  submenuHeight = 160,
  viewportWidth = 1280,
  viewportHeight = 800,
  padding = 8,
  gap = 4
} = {}) {
  const vw = Math.max(240, Number(viewportWidth) || 1280);
  const vh = Math.max(200, Number(viewportHeight) || 800);
  const pad = Math.max(0, Number(padding) || 0);
  const g = Math.max(0, Number(gap) || 0);
  const sw = Math.max(120, Math.min(vw - pad * 2, Number(submenuWidth) || 196));
  const maxHeight = Math.max(120, vh - pad * 2);
  const sh = Math.min(Math.max(36, Number(submenuHeight) || 160), maxHeight);

  const parentRight = Number(parentMenuRect?.right);
  const parentLeft = Number(parentMenuRect?.left);
  const trigRight = Number(triggerRect?.right);
  const baseRight = Number.isFinite(parentRight) && parentRight > 0
    ? parentRight
    : (Number.isFinite(trigRight) && trigRight > 0 ? trigRight : pad);
  const baseLeft = Number.isFinite(parentLeft) && parentLeft > 0 ? parentLeft : pad;

  let left = baseRight + g;
  let placement = 'right';
  if (left + sw + pad > vw) {
    placement = 'left';
    left = Math.max(pad, Math.min(baseLeft - sw - g, vw - sw - pad));
  }

  const anchorTop = Number.isFinite(Number(triggerRect?.top))
    ? Number(triggerRect.top)
    : (Number.isFinite(Number(parentMenuRect?.top)) ? Number(parentMenuRect.top) : pad + 5);
  const rawTop = anchorTop - 5;
  let top = Math.max(pad, rawTop);
  if (top + sh + pad > vh) {
    top = Math.max(pad, vh - sh - pad);
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight: Math.round(maxHeight),
    placement
  };
}

const SUBMENU_SAFE_TRIANGLE_SPEC = Object.freeze({
  apexBackoffPx: 6,
  verticalPadPx: 8,
  dwellSwitchMs: 320
});

function computeSubmenuSafeTriangle({
  anchorPoint = null,
  submenuRect = null,
  placement = 'right',
  spec = SUBMENU_SAFE_TRIANGLE_SPEC
} = {}) {
  const dir = placement === 'left' ? 'left' : 'right';
  const backoff = Number.isFinite(Number(spec?.apexBackoffPx))
    ? Number(spec.apexBackoffPx)
    : SUBMENU_SAFE_TRIANGLE_SPEC.apexBackoffPx;
  const padY = Number.isFinite(Number(spec?.verticalPadPx))
    ? Number(spec.verticalPadPx)
    : SUBMENU_SAFE_TRIANGLE_SPEC.verticalPadPx;

  const subLeft = Number(submenuRect?.left) || 0;
  const subTop = Number(submenuRect?.top) || 0;
  const subRight = Number.isFinite(Number(submenuRect?.right))
    ? Number(submenuRect.right)
    : subLeft + (Number(submenuRect?.width) || 0);
  const subBottom = Number.isFinite(Number(submenuRect?.bottom))
    ? Number(submenuRect.bottom)
    : subTop + (Number(submenuRect?.height) || 0);

  const edgeX = dir === 'left' ? subRight : subLeft;
  const rawX = Number.isFinite(Number(anchorPoint?.x)) ? Number(anchorPoint.x) : (dir === 'left' ? edgeX + 24 : edgeX - 24);
  const rawY = Number.isFinite(Number(anchorPoint?.y)) ? Number(anchorPoint.y) : Math.round((subTop + subBottom) / 2);

  const apexX = dir === 'left'
    ? Math.max(rawX + backoff, edgeX + 1)
    : Math.min(rawX - backoff, edgeX - 1);
  const topVertex = { x: Math.round(edgeX), y: Math.round(subTop - padY) };
  const bottomVertex = { x: Math.round(edgeX), y: Math.round(subBottom + padY) };

  return {
    placement: dir,
    apex: { x: Math.round(apexX), y: Math.round(rawY) },
    topVertex,
    bottomVertex,
    edgeX: Math.round(edgeX),
    verticalSpan: bottomVertex.y - topVertex.y,
    apexBackoffPx: backoff,
    verticalPadPx: padY
  };
}

function isPointInSafeTriangle(point, triangle) {
  if (!point || !triangle?.apex || !triangle?.topVertex || !triangle?.bottomVertex) return false;
  const px = Number(point.x);
  const py = Number(point.y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  const a = triangle.apex;
  const b = triangle.topVertex;
  const c = triangle.bottomVertex;
  const cross = (o, u, v) => (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x);
  const d1 = cross({ x: px, y: py }, a, b);
  const d2 = cross({ x: px, y: py }, b, c);
  const d3 = cross({ x: px, y: py }, c, a);
  const eps = 1e-6;
  const hasNeg = d1 < -eps || d2 < -eps || d3 < -eps;
  const hasPos = d1 > eps || d2 > eps || d3 > eps;
  return !(hasNeg && hasPos);
}

module.exports = {
  mount,
  dispose,
  findNativeSettingsButtonElement,
  computeFlyoutMenuPosition,
  computeSubmenuFlyoutPosition,
  SUBMENU_SAFE_TRIANGLE_SPEC,
  computeSubmenuSafeTriangle,
  isPointInSafeTriangle,
  sortWorktreesForView,
  reorderArray,
  normalizePathForCompare,
  formatRelativeTime,
  getLatestReplyTimestamp,
  getLatestReplyMs,
  resolveSessionDisplayTitle,
  hasRealSessionTitle,
  normalizeLocaleTag,
  resolveTranslation
};
