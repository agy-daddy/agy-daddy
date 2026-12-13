'use strict';

const CHAT_NAV_STYLES = `
/* Agy-Daddy Chat Navigation & Inline File Editor Styles (auto-follows host --ag-* theme tokens) */

#agy-chat-nav-fab,
#agy-chat-nav-sheet-backdrop,
#agy-chat-nav-sheet {
  display: none;
}

#agy-chat-nav-float {
  position: fixed;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 15;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 5px 4px;
  border-radius: 11px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 8px 24px rgba(15, 23, 42, 0.12), 0 1px 4px rgba(15, 23, 42, 0.06));
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

#agy-chat-nav-float[data-under-dialog="true"] {
  z-index: 1;
}

#agy-chat-nav-float > button,
#agy-chat-nav-extra > button {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 7px;
  font-size: 11px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--ag-text-secondary, #3f3f46);
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-chat-nav-float > button svg,
#agy-chat-nav-extra > button svg {
  display: block;
  flex-shrink: 0;
  pointer-events: none;
}

#agy-chat-nav-float > button:hover,
#agy-chat-nav-extra > button:hover,
#agy-nav-think[data-active="true"],
#agy-nav-search-toggle[data-active="true"],
#agy-nav-copy-id[data-active="true"],
#agy-nav-export-md[data-active="true"],
#agy-nav-export-png[data-active="true"],
#agy-nav-batch-manage[data-active="true"] {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
  color: var(--ag-text-primary, #18181b);
}

#agy-chat-nav-float > button:disabled,
#agy-nav-export-md[data-loading="true"],
#agy-nav-export-png[data-loading="true"] {
  opacity: 0.55;
  cursor: wait;
}

#agy-export-format-menu {
  position: absolute;
  right: calc(100% + 8px);
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 124px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 6px;
  border-radius: 10px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 10px 26px rgba(15, 23, 42, 0.14));
  z-index: 15;
}

#agy-export-format-menu[hidden] {
  display: none !important;
}

.agy-export-format-title {
  padding: 2px 6px 4px 6px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--ag-text-muted, #71717a);
  white-space: nowrap;
}

#agy-export-format-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--ag-text-primary, #18181b);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  text-align: left;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-export-format-menu button:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
}

#agy-export-format-menu button:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 1px;
}

.agy-export-format-ext {
  font-size: 10.5px;
  color: var(--ag-text-muted, #71717a);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.agy-export-format-divider {
  height: 1px;
  margin: 3px 4px;
  background: var(--ag-border-panel, rgba(15, 23, 42, 0.10));
}

#agy-export-format-menu button.agy-export-format-all {
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.055));
  font-weight: 600;
}

#agy-export-format-menu button.agy-export-format-all:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.16));
}

#agy-chat-nav-toast {
  position: absolute;
  right: calc(100% + 8px);
  top: 50%;
  transform: translateY(-50%);
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  line-height: 1.35;
  white-space: nowrap;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 8px 24px rgba(15, 23, 42, 0.12));
  color: var(--ag-text-primary, #18181b);
  pointer-events: none;
  z-index: 10;
}

#agy-chat-nav-toast[data-tone="error"] {
  color: var(--ag-ring-danger, #ef4444);
  border-color: rgba(239, 68, 68, 0.45);
}

#agy-chat-nav-toast[hidden] {
  display: none !important;
}

#agy-chat-nav-float > button:focus-visible,
#agy-chat-nav-extra > button:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 1px;
}

#agy-chat-nav-extra {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

#agy-chat-nav-extra:empty {
  display: none;
}

#agy-chat-search-slot.agy-search-collapsed {
  position: absolute;
  right: calc(100% + 8px);
  bottom: 0;
  opacity: 0;
  pointer-events: none;
  transform: translateX(6px);
  transition: opacity 0.16s ease, transform 0.16s ease;
}

#agy-chat-search-slot.agy-search-open {
  position: absolute;
  right: calc(100% + 8px);
  bottom: 0;
  opacity: 1;
  pointer-events: auto;
  transform: translateX(0);
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.agy-conv-shortcut-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  margin-left: auto;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.14));
  color: var(--ag-text-primary, #18181b);
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
}

#agy-file-editor-controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 9px;
  margin-left: 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.10));
  border: none;
  color: var(--ag-text-primary, #18181b);
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-file-editor-controls:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.18));
}

#agy-file-editor-controls:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 2px;
}

#agy-inline-file-editor-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  margin: 8px;
  border-radius: 12px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 8px 24px rgba(15, 23, 42, 0.10));
}

#agy-inline-file-textarea {
  width: 100%;
  min-height: 220px;
  padding: 8px 10px;
  border-radius: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  background: var(--ag-bg-input, rgba(15, 23, 42, 0.04));
  border: 1px solid var(--ag-border-subcard, rgba(15, 23, 42, 0.10));
  color: var(--ag-text-primary, #18181b);
  outline: none;
  resize: vertical;
  box-sizing: border-box;
}

#agy-inline-file-textarea:focus {
  border-color: var(--ag-accent-border-hover, rgba(113, 113, 122, 0.48));
}

#agy-inline-file-save,
#agy-inline-file-done {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.10));
  border: none;
  color: var(--ag-text-primary, #18181b);
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-inline-file-save {
  background: var(--ag-primary-bg, #18181b);
  color: var(--ag-primary-fg, #ffffff);
}

#agy-inline-file-save:hover {
  opacity: 0.88;
}

#agy-inline-file-done:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.18));
}

#agy-chat-search-box {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  max-width: calc(var(--agy-chat-area-width, 100vw) - 56px);
  box-sizing: border-box;
  border-radius: 10px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 10px 26px rgba(15, 23, 42, 0.14));
  color: var(--ag-text-primary, #18181b);
  white-space: nowrap;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

#agy-chat-search-input {
  width: 152px;
  min-width: 96px;
  flex: 1 1 152px;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  font-size: 12px;
  background: var(--ag-bg-input, rgba(15, 23, 42, 0.04));
  border: 1px solid var(--ag-border-subcard, rgba(15, 23, 42, 0.10));
  color: var(--ag-text-primary, #18181b);
  outline: none;
}

#agy-chat-search-input:focus {
  border-color: var(--ag-accent-border-hover, rgba(113, 113, 122, 0.45));
}

#agy-chat-search-box button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 999px;
  border: none;
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.055));
  color: var(--ag-text-secondary, #3f3f46);
  font-size: 11px;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-chat-search-box button:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.16));
  color: var(--ag-text-primary, #18181b);
}

#agy-chat-search-box button:disabled {
  opacity: 0.38;
  cursor: default;
  pointer-events: none;
}

#agy-chat-search-box button:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 1px;
}

#agy-chat-search-count {
  font-size: 11px;
  color: var(--ag-text-muted, #71717a);
  min-width: 28px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

#agy-chat-search-count[data-empty="true"] {
  color: var(--ag-ring-danger, #ef4444);
}

::highlight(agy-search-hit) {
  background-color: rgba(250, 204, 21, 0.30);
  color: inherit;
}

::highlight(agy-search-active) {
  background-color: rgba(245, 158, 11, 0.78);
  color: #111827;
}

[data-agy-search-hit="hit"] {
  outline: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.34));
  background-color: var(--ag-bg-subcard, rgba(113, 113, 122, 0.08));
  border-radius: 6px;
}

[data-agy-search-hit="active"] {
  outline: 1.5px solid var(--ag-ring-warn, #f59e0b);
  outline-offset: 2px;
  background-color: rgba(245, 158, 11, 0.08);
  border-radius: 6px;
}

/* Sticky Code Block Headers & Smart Folding */
[data-agy-code-wrap="1"] {
  overflow: visible !important;
}

[data-agy-code-wrap="1"] > pre {
  overflow-x: auto;
}

.agy-code-header,
[data-agy-code-header="native"],
[data-agy-code-header="injected"] {
  position: sticky;
  top: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 30px;
  padding: 4px 10px;
  background: var(--ag-bg-card, #ffffff);
  border-bottom: 1px solid var(--ag-border-subcard, rgba(15, 23, 42, 0.09));
  color: var(--ag-text-secondary, #3f3f46);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  font-size: 11.5px;
  box-sizing: border-box;
}

[data-agy-code-header="injected"] {
  border: 1px solid var(--ag-border-card, rgba(15, 23, 42, 0.10));
  border-bottom: 1px solid var(--ag-border-subcard, rgba(15, 23, 42, 0.09));
  border-top-left-radius: 8px;
  border-top-right-radius: 8px;
}

[data-agy-code-header="static"],
[data-agy-sticky-ended="true"] {
  position: relative;
  top: auto;
}

.agy-code-header[hidden],
.agy-code-fold-btn[hidden],
.agy-code-collapsed-bar[hidden] {
  display: none !important;
}

.agy-code-header-left,
.agy-code-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.agy-code-lang {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  color: var(--ag-text-primary, #18181b);
  text-transform: lowercase;
}

.agy-code-lines {
  font-size: 10.5px;
  color: var(--ag-text-muted, #71717a);
  font-variant-numeric: tabular-nums;
}

.agy-code-fold-btn,
.agy-code-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border-radius: 6px;
  border: none;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.10));
  color: var(--ag-text-secondary, #3f3f46);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-code-fold-btn:hover,
.agy-code-copy-btn:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.18));
  color: var(--ag-text-primary, #18181b);
}

.agy-code-fold-btn:focus-visible,
.agy-code-copy-btn:focus-visible,
.agy-code-collapsed-bar:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 1px;
}

pre[data-agy-code-collapsed="true"] {
  max-height: 0 !important;
  min-height: 0 !important;
  height: 0 !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  margin-top: 0 !important;
  margin-bottom: 0 !important;
  overflow: hidden !important;
  border-top: none !important;
  border-bottom: none !important;
  opacity: 0;
  pointer-events: none;
}

.agy-code-collapsed-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 28px;
  padding: 0 12px;
  border: 1px dashed var(--ag-border-card, rgba(113, 113, 122, 0.24));
  border-bottom-left-radius: 8px;
  border-bottom-right-radius: 8px;
  background: var(--ag-bg-subcard, rgba(113, 113, 122, 0.05));
  color: var(--ag-text-muted, #71717a);
  font-size: 11.5px;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-code-collapsed-bar:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
  color: var(--ag-text-primary, #18181b);
}

/* Left Conversation Outline Rail & Hover Popover */
#agy-chat-outline-rail {
  position: fixed;
  left: 8px;
  top: 72px;
  width: 18px;
  min-height: 120px;
  z-index: 14;
  display: flex;
  align-items: stretch;
  justify-content: center;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

#agy-chat-outline-rail[data-native-rail="true"] {
  position: relative;
  left: auto;
  top: auto;
  height: 100%;
}

#agy-chat-outline-rail[data-under-dialog="true"] {
  z-index: 1;
}

#agy-chat-outline-rail[hidden],
#agy-chat-outline-popover[hidden] {
  display: none !important;
}

.agy-chat-outline-tracks {
  position: relative;
  width: 100%;
  height: 100%;
}

.agy-rail-tick {
  position: absolute;
  left: 2px;
  width: 10px;
  height: 3px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--ag-text-muted, rgba(113, 113, 122, 0.45));
  opacity: 0.52;
  cursor: pointer;
  transform: translateY(-50%);
  transition: width 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), background-color 140ms ease;
}

.agy-rail-tick[data-key-question="true"] {
  width: 13px;
  background: var(--ag-ring-warn, #f59e0b);
  opacity: 0.72;
}

.agy-rail-tick:hover,
.agy-rail-tick[data-active="true"] {
  width: 16px;
  opacity: 1;
  background: var(--ag-text-primary, #18181b);
}

.agy-rail-tick[data-key-question="true"][data-active="true"] {
  background: var(--ag-ring-warn, #f59e0b);
}

#agy-chat-outline-popover {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  width: 288px;
  max-height: min(460px, 72vh);
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border-radius: 12px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 12px 30px rgba(15, 23, 42, 0.16));
  color: var(--ag-text-primary, #18181b);
  z-index: 15;
  box-sizing: border-box;
}

.agy-outline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px;
}

.agy-outline-compact-toggle {
  display: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 10px;
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.14));
  background: var(--ag-bg-panel, #ffffff);
  color: var(--ag-text-primary, #18181b);
  box-shadow: var(--ag-shadow-panel, 0 8px 24px rgba(15, 23, 42, 0.14));
  cursor: pointer;
}

.agy-outline-close-btn {
  display: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ag-text-secondary, #52525b);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.agy-outline-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary, #18181b);
}

.agy-outline-filters {
  display: flex;
  align-items: center;
  gap: 4px;
}

.agy-outline-filter-btn {
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.2));
  background: transparent;
  color: var(--ag-text-secondary, #3f3f46);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.agy-outline-filter-btn[data-active="true"] {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.16));
  color: var(--ag-text-primary, #18181b);
  border-color: var(--ag-accent-border-hover, rgba(113, 113, 122, 0.35));
}

.agy-outline-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  max-height: 360px;
  padding-right: 2px;
}

.agy-outline-item,
.agy-outline-subheading {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 7px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ag-text-primary, #18181b);
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.agy-outline-item:hover,
.agy-outline-subheading:hover,
.agy-outline-item[data-active="true"] {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
}

.agy-outline-idx {
  flex-shrink: 0;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--ag-text-muted, #71717a);
  font-variant-numeric: tabular-nums;
}

.agy-outline-item[data-key-question="true"] .agy-outline-idx {
  color: var(--ag-ring-warn, #f59e0b);
}

.agy-outline-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-outline-code-tag {
  flex-shrink: 0;
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.12));
  color: var(--ag-text-muted, #71717a);
}

.agy-outline-subheading {
  padding-left: 22px;
  font-size: 11px;
  color: var(--ag-text-secondary, #3f3f46);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.agy-outline-empty {
  padding: 14px 8px;
  text-align: center;
  font-size: 11.5px;
  color: var(--ag-text-muted, #71717a);
}

#agy-export-png-popover {
  position: absolute;
  right: calc(100% + 8px);
  top: 50%;
  transform: translateY(-50%);
  width: 248px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 11px;
  border-radius: 11px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.12));
  box-shadow: var(--ag-shadow-panel, 0 12px 28px rgba(15, 23, 42, 0.16));
  color: var(--ag-text-primary, #18181b);
  z-index: 16;
  box-sizing: border-box;
}

#agy-export-png-popover[hidden],
#agy-batch-sessions-panel[hidden],
#agy-batch-delete-confirm-dialog[hidden] {
  display: none !important;
}

.agy-png-popover-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary, #18181b);
}

.agy-png-range-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--ag-text-secondary, #3f3f46);
}

.agy-png-range-row input {
  width: 64px;
  height: 26px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.04));
  color: var(--ag-text-primary, #18181b);
  font-size: 11.5px;
}

.agy-png-check-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ag-text-secondary, #3f3f46);
  cursor: pointer;
}

.agy-png-actions {
  display: flex;
  gap: 6px;
  margin-top: 2px;
}

.agy-png-actions button {
  flex: 1 1 0;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.05));
  color: var(--ag-text-primary, #18181b);
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
}

.agy-png-actions button:hover:not(.agy-btn-primary) {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
}

.agy-png-actions button.agy-btn-primary {
  background: var(--ag-custom-token-accent, #a78bfa);
  border-color: var(--ag-custom-token-accent, #a78bfa);
  color: #18181b;
}

.agy-png-actions button.agy-btn-primary:hover {
  opacity: 0.92;
}

#agy-batch-sessions-panel {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: min(560px, 92vw);
  max-height: min(640px, calc(100vh - 32px));
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid var(--ag-border-panel, rgba(15, 23, 42, 0.14));
  box-shadow: var(--ag-shadow-panel, 0 18px 46px rgba(15, 23, 42, 0.22));
  color: var(--ag-text-primary, #18181b);
  z-index: 20;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

.agy-batch-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.agy-batch-title {
  font-size: 14px;
  font-weight: 700;
}

.agy-batch-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.agy-batch-header-actions button,
.agy-batch-tabs button,
.agy-batch-toolbar button {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: transparent;
  color: var(--ag-text-primary, #18181b);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms ease;
}

.agy-batch-header-actions button:hover:not(:disabled),
.agy-batch-tabs button:hover:not([data-active="true"]),
.agy-batch-toolbar button:hover:not(:disabled) {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
}

.agy-batch-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
}

.agy-batch-tabs button[data-active="true"] {
  background: var(--ag-custom-token-accent, #a78bfa);
  border-color: var(--ag-custom-token-accent, #a78bfa);
  color: #18181b;
  font-weight: 600;
}

#agy-batch-search-input {
  flex: 1 1 auto;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.04));
  color: var(--ag-text-primary, #18181b);
  font-size: 12px;
}

.agy-batch-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 9px;
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.04));
}

.agy-batch-select-all-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  cursor: pointer;
}

#agy-batch-selected-count {
  font-size: 11.5px;
  color: var(--ag-text-muted, #71717a);
  margin-right: auto;
}

.agy-batch-toolbar button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

#agy-batch-delete-btn {
  color: var(--ag-ring-danger, #ef4444);
  border-color: rgba(239, 68, 68, 0.4);
}

#agy-batch-status-msg {
  font-size: 11.5px;
  color: var(--ag-text-muted, #71717a);
  min-height: 16px;
}

#agy-batch-session-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  max-height: 360px;
  padding-right: 2px;
}

.agy-batch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.16));
  background: transparent;
  cursor: pointer;
}

.agy-batch-row[data-selected="true"] {
  background: rgba(167, 139, 250, 0.12);
  border-color: var(--ag-custom-token-accent, #a78bfa);
}

.agy-batch-row-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 500;
}

.agy-batch-row-badge {
  flex-shrink: 0;
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.12));
  color: var(--ag-text-muted, #71717a);
}

.agy-batch-row-badge[data-archived="true"] {
  background: rgba(167, 139, 250, 0.18);
  color: var(--ag-custom-token-accent, #a78bfa);
}

html[data-agy-theme="light"] .agy-batch-row-badge[data-archived="true"] {
  color: #6d28d9;
}

#agy-batch-delete-confirm-dialog {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: min(440px, 90vw);
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  border-radius: 13px;
  background: var(--ag-bg-panel, #ffffff);
  border: 1px solid rgba(239, 68, 68, 0.45);
  box-shadow: var(--ag-shadow-panel, 0 20px 50px rgba(15, 23, 42, 0.28));
  color: var(--ag-text-primary, #18181b);
  z-index: 22;
  box-sizing: border-box;
}

.agy-batch-confirm-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--ag-ring-danger, #ef4444);
}

.agy-batch-confirm-desc {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ag-text-secondary, #3f3f46);
}

.agy-batch-confirm-list {
  margin: 0;
  padding: 8px 12px 8px 24px;
  border-radius: 8px;
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.04));
  font-size: 12px;
  flex: 1 1 auto;
  min-height: 0;
  max-height: 160px;
  overflow-y: auto;
}

.agy-batch-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.agy-batch-confirm-actions button {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: transparent;
  color: var(--ag-text-primary, #18181b);
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
}

.agy-batch-confirm-actions button:hover:not(#agy-batch-delete-confirm) {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
}

#agy-batch-delete-confirm {
  background: #dc2626;
  border-color: #dc2626;
  color: #ffffff;
}

#agy-batch-delete-confirm:hover {
  opacity: 0.92;
}

.agy-outline-item-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
}

.agy-outline-item-wrap .agy-outline-item {
  flex: 1 1 auto;
  min-width: 0;
}

.agy-outline-revert-btn {
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.25));
  background: transparent;
  color: var(--ag-text-secondary, #52525b);
  font-size: 10.5px;
  font-weight: 500;
  cursor: pointer;
  opacity: 0.72;
  transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.agy-outline-item-wrap:hover .agy-outline-revert-btn,
.agy-outline-revert-btn:focus-visible {
  opacity: 1;
}

.agy-outline-revert-btn:hover {
  background: var(--ag-bg-control-hover, rgba(239, 68, 68, 0.12));
  color: var(--ag-ring-danger, #ef4444);
  border-color: var(--ag-ring-danger, rgba(239, 68, 68, 0.45));
}

#agy-revert-confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 24;
  background: rgba(9, 9, 11, 0.48);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

#agy-revert-confirm-modal {
  width: min(420px, 100%);
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  border-radius: 12px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.28));
  background: var(--ag-bg-popover, var(--ag-bg-panel, #ffffff));
  color: var(--ag-text-primary, #18181b);
  box-shadow: var(--ag-shadow-panel, 0 18px 48px rgba(0, 0, 0, 0.28));
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
}

.agy-revert-modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ag-text-primary, #18181b);
}

.agy-revert-modal-preview {
  padding: 6px 9px;
  border-radius: 7px;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.1));
  color: var(--ag-text-secondary, #3f3f46);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-revert-modal-warn {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ag-ring-warn, #d97706);
  font-weight: 500;
}

.agy-revert-modal-scope {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ag-text-secondary, #3f3f46);
}

.agy-revert-modal-option {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--ag-text-primary, #18181b);
  cursor: pointer;
  user-select: none;
}

.agy-revert-modal-error {
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid var(--ag-ring-danger, rgba(239, 68, 68, 0.45));
  background: rgba(239, 68, 68, 0.1);
  color: var(--ag-ring-danger, #dc2626);
  font-size: 12px;
  line-height: 1.4;
}

.agy-revert-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
  flex-shrink: 0;
}

.agy-revert-modal-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.28));
  background: transparent;
  color: var(--ag-text-primary, #18181b);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
}

.agy-revert-modal-btn:hover:not(:disabled):not(.agy-revert-modal-btn-danger) {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.14));
}

.agy-revert-modal-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.agy-revert-modal-btn-danger {
  border-color: #dc2626;
  background: #dc2626;
  color: #ffffff;
}

.agy-revert-modal-btn-danger:hover:not(:disabled) {
  opacity: 0.92;
}

.agy-outline-item:focus-visible,
.agy-outline-subheading:focus-visible,
.agy-outline-revert-btn:focus-visible,
.agy-png-range-row input:focus-visible,
.agy-png-actions button:focus-visible,
.agy-batch-header-actions button:focus-visible,
.agy-batch-tabs button:focus-visible,
.agy-batch-toolbar button:focus-visible,
#agy-batch-search-input:focus-visible,
.agy-batch-row:focus-visible,
.agy-batch-confirm-actions button:focus-visible,
.agy-revert-modal-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  #agy-chat-nav-float > button,
  #agy-chat-nav-extra > button,
  #agy-export-format-menu button,
  #agy-chat-search-slot.agy-search-collapsed,
  .agy-code-collapsed-bar,
  .agy-outline-item,
  .agy-outline-subheading,
  .agy-outline-revert-btn,
  .agy-png-actions button,
  .agy-batch-header-actions button,
  .agy-batch-tabs button,
  .agy-batch-toolbar button,
  .agy-batch-confirm-actions button,
  .agy-revert-modal-btn {
    transition: none;
  }
}

@media (max-width: 600px) {
  #agy-chat-outline-rail,
  #agy-chat-outline-rail[data-native-rail="true"] {
    position: fixed;
    left: auto;
    right: 8px;
    top: auto;
    bottom: calc(var(--ag-safe-bottom, 36px) + 56px);
    width: 36px;
    height: 36px;
    min-height: 36px;
    z-index: 16;
  }
  .agy-chat-outline-tracks {
    display: none;
  }
  .agy-outline-compact-toggle,
  .agy-outline-close-btn {
    display: inline-flex;
  }
  #agy-chat-outline-popover {
    position: fixed;
    left: 8px;
    right: 8px;
    top: auto;
    bottom: calc(var(--ag-safe-bottom, 36px) + 100px);
    width: auto;
    max-width: calc(100vw - 16px);
    max-height: min(400px, calc(100vh - 140px - var(--ag-safe-bottom, 36px)));
    z-index: 20;
  }
  #agy-export-format-menu,
  #agy-export-png-popover {
    position: fixed;
    left: 8px;
    right: 8px;
    top: auto;
    bottom: calc(var(--ag-safe-bottom, 36px) + 12px);
    transform: none;
    width: auto;
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 80px - var(--ag-safe-bottom, 36px));
  }
}

@media (max-width: 600px), (max-height: 560px) {
  #agy-chat-nav-float > button,
  #agy-chat-nav-extra > button {
    width: 32px;
    height: 32px;
  }
  .agy-code-fold-btn,
  .agy-code-copy-btn {
    min-height: 32px;
    height: auto;
    padding: 0 10px;
  }
  .agy-outline-item,
  .agy-outline-subheading,
  .agy-outline-filter-btn,
  .agy-outline-revert-btn {
    min-height: 32px;
  }
  .agy-outline-revert-btn {
    opacity: 1;
  }
  #agy-batch-sessions-panel {
    top: calc(50% - var(--ag-safe-bottom, 36px) / 2);
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
    padding: 12px;
  }
  .agy-batch-header-actions button,
  .agy-batch-tabs button,
  .agy-batch-toolbar button {
    min-height: 32px;
    height: auto;
  }
  #agy-revert-confirm-backdrop {
    padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
  }
  #agy-revert-confirm-modal {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  }
  .agy-revert-modal-btn {
    min-height: 36px;
    height: auto;
  }
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-float {
  display: none !important;
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-fab {
  position: fixed;
  right: 12px;
  bottom: calc(var(--ag-safe-bottom, 36px) + 64px);
  z-index: 16;
  display: flex;
  align-items: center;
  gap: 6px;
}

html[data-agy-compact-viewport="true"] .agy-chat-nav-fab-pill {
  position: relative;
  min-width: 44px;
  min-height: 44px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-panel, rgba(161, 161, 170, 0.22));
  background: var(--ag-bg-panel, rgba(24, 24, 27, 0.92));
  color: var(--ag-text-primary, #f4f4f5);
  box-shadow: var(--ag-shadow-panel, 0 8px 24px rgba(15, 23, 42, 0.24));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

html[data-agy-compact-viewport="true"] .agy-chat-nav-fab-pill[hidden] {
  display: none !important;
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-sheet-backdrop {
  display: block;
  position: fixed;
  inset: 0;
  z-index: 21;
  background: rgba(0, 0, 0, 0.45);
  opacity: var(--agy-sheet-backdrop-progress, 1);
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-sheet-backdrop[hidden] {
  display: none !important;
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 22;
  width: 100%;
  max-width: min(520px, 100vw);
  margin: 0 auto;
  max-height: min(82dvh, calc(100vh - 44px - var(--ag-safe-bottom, 0px)));
  display: flex;
  flex-direction: column;
  border-radius: 18px 18px 0 0;
  border: 1px solid var(--ag-border-panel, rgba(161, 161, 170, 0.22));
  border-bottom: none;
  background: var(--ag-bg-panel, #16161a);
  color: var(--ag-text-primary, #f4f4f5);
  box-shadow: var(--ag-shadow-panel, 0 14px 36px rgba(15, 23, 42, 0.28));
  padding-bottom: max(env(safe-area-inset-bottom, 0px), var(--ag-safe-bottom, 0px));
  overflow: hidden;
  transform: translate3d(0, var(--agy-sheet-drag-y, 0px), 0);
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-sheet[hidden] {
  display: none !important;
}

html[data-agy-compact-viewport="true"] #agy-chat-nav-sheet[data-dragging="1"] {
  transition: none !important;
}

.agy-sheet-handle-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 24px;
  padding: 8px 0 4px;
  flex-shrink: 0;
  touch-action: none;
  cursor: grab;
}

.agy-sheet-handle {
  width: 38px;
  height: 4px;
  border-radius: 999px;
  background: var(--ag-border-panel, rgba(161, 161, 170, 0.35));
}

.agy-sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 12px 10px 16px;
  border-bottom: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.16));
  flex-shrink: 0;
}

.agy-sheet-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-sheet-close-btn {
  min-width: 36px;
  min-height: 36px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.2));
  background: var(--ag-bg-control, rgba(161, 161, 170, 0.08));
  color: var(--ag-text-secondary, #d4d4d8);
  font-size: 15px;
  cursor: pointer;
}

.agy-sheet-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.agy-sheet-search-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.agy-sheet-search-input {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 40px;
  padding: 6px 12px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-panel, rgba(161, 161, 170, 0.22));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.06));
  color: var(--ag-text-primary, #f4f4f5);
  font-size: 14px;
}

.agy-sheet-search-input[data-invalid="true"] {
  border-color: rgba(239, 68, 68, 0.65);
}

.agy-sheet-toggle-btn {
  min-width: 40px;
  min-height: 40px;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.18));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.06));
  color: var(--ag-text-secondary, #d4d4d8);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.agy-sheet-toggle-btn[data-active="true"] {
  border-color: var(--ag-custom-token-accent, #a78bfa);
  background: var(--ag-accent-soft, rgba(167, 139, 250, 0.16));
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-sheet-match-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.agy-sheet-match-bar[hidden] {
  display: none !important;
}

.agy-sheet-match-count {
  font-size: 12px;
  color: var(--ag-text-secondary, #d4d4d8);
  font-variant-numeric: tabular-nums;
}

.agy-sheet-match-actions {
  display: flex;
  gap: 6px;
}

.agy-sheet-grid4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.agy-sheet-grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.agy-sheet-grid2[hidden] {
  display: none !important;
}

.agy-sheet-nav-btn {
  min-height: 42px;
  padding: 0 8px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.16));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.06));
  color: var(--ag-text-primary, #f4f4f5);
  font-size: 12px;
  font-weight: 550;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
}

.agy-sheet-nav-btn[data-active="true"] {
  border-color: var(--ag-custom-token-accent, #a78bfa);
  background: var(--ag-accent-soft, rgba(167, 139, 250, 0.16));
}

html[data-agy-compact-viewport="true"] #agy-chat-outline-rail,
html[data-agy-compact-viewport="true"] #agy-chat-outline-rail[data-native-rail="true"] {
  position: fixed;
  left: 0;
  right: auto;
  top: 0;
  bottom: auto;
  width: 0;
  height: 0;
  min-height: 0;
  padding: 0;
  margin: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  overflow: visible;
  pointer-events: none;
  z-index: 16;
}
html[data-agy-compact-viewport="true"] .agy-chat-outline-tracks,
html[data-agy-compact-viewport="true"] .agy-outline-compact-toggle {
  display: none !important;
}
html[data-agy-compact-viewport="true"] .agy-outline-close-btn {
  display: inline-flex;
}
html[data-agy-compact-viewport="true"] #agy-chat-outline-popover {
  pointer-events: auto;
  position: fixed;
  left: 0;
  right: 0;
  top: auto;
  bottom: 0;
  width: 100%;
  max-width: min(520px, 100vw);
  margin: 0 auto;
  border-radius: 18px 18px 0 0;
  max-height: min(76dvh, calc(100vh - 60px - var(--ag-safe-bottom, 36px)));
  z-index: 20;
}
html[data-agy-compact-viewport="true"] #agy-export-format-menu,
html[data-agy-compact-viewport="true"] #agy-export-png-popover {
  position: fixed;
  left: 8px;
  right: 8px;
  top: auto;
  bottom: calc(var(--ag-safe-bottom, 36px) + 12px);
  transform: none;
  width: auto;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 80px - var(--ag-safe-bottom, 36px));
}
html[data-agy-short-viewport="true"] #agy-chat-nav-float > button,
html[data-agy-short-viewport="true"] #agy-chat-nav-extra > button {
  width: 32px;
  height: 32px;
}
html[data-agy-compact-viewport="true"] .agy-code-fold-btn,
html[data-agy-compact-viewport="true"] .agy-code-copy-btn {
  min-height: 24px;
  height: 24px;
  padding: 0 8px;
}
html[data-agy-short-viewport="true"] .agy-code-fold-btn,
html[data-agy-short-viewport="true"] .agy-code-copy-btn {
  min-height: 32px;
  height: auto;
  padding: 0 10px;
}
html[data-agy-compact-viewport="true"] .agy-outline-item,
html[data-agy-compact-viewport="true"] .agy-outline-subheading,
html[data-agy-compact-viewport="true"] .agy-outline-filter-btn,
html[data-agy-compact-viewport="true"] .agy-outline-revert-btn,
html[data-agy-short-viewport="true"] .agy-outline-item,
html[data-agy-short-viewport="true"] .agy-outline-subheading,
html[data-agy-short-viewport="true"] .agy-outline-filter-btn,
html[data-agy-short-viewport="true"] .agy-outline-revert-btn {
  min-height: 32px;
}
html[data-agy-compact-viewport="true"] .agy-outline-revert-btn,
html[data-agy-short-viewport="true"] .agy-outline-revert-btn {
  opacity: 1;
}
html[data-agy-compact-viewport="true"] #agy-batch-sessions-panel,
html[data-agy-short-viewport="true"] #agy-batch-sessions-panel {
  top: calc(50% - var(--ag-safe-bottom, 36px) / 2);
  width: calc(100vw - 16px);
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  padding: 12px;
}
html[data-agy-compact-viewport="true"] .agy-batch-header-actions button,
html[data-agy-compact-viewport="true"] .agy-batch-tabs button,
html[data-agy-compact-viewport="true"] .agy-batch-toolbar button,
html[data-agy-short-viewport="true"] .agy-batch-header-actions button,
html[data-agy-short-viewport="true"] .agy-batch-tabs button,
html[data-agy-short-viewport="true"] .agy-batch-toolbar button {
  min-height: 32px;
  height: auto;
}
html[data-agy-compact-viewport="true"] #agy-revert-confirm-backdrop,
html[data-agy-short-viewport="true"] #agy-revert-confirm-backdrop {
  padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
}
html[data-agy-compact-viewport="true"] #agy-revert-confirm-modal,
html[data-agy-short-viewport="true"] #agy-revert-confirm-modal {
  width: calc(100vw - 16px);
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
}
html[data-agy-compact-viewport="true"] .agy-revert-modal-btn,
html[data-agy-short-viewport="true"] .agy-revert-modal-btn {
  min-height: 36px;
  height: auto;
}
`.trim();

module.exports = {
  CHAT_NAV_STYLES
};
