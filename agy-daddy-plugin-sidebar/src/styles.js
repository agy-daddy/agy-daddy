'use strict';

const {
  CONVERSATION_ACTIONS_HOST_CSS,
  CONVERSATION_ACTIONS_SHADOW_CSS
} = require('./conversation-actions');

/**
 * Light DOM CSS injected via ctx.styles.inject to toggle between Enhanced and Native sidebar views
 * without removing native DOM nodes.
 */
const HOST_TOGGLE_CSS = `
[data-agy-sidebar-host="1"] {
  position: relative;
}
[data-agy-sidebar-mode="enhanced"] > *:not(#agy-sidebar-enhanced-root):not([data-agy-keep-native-header="1"]) {
  display: none !important;
}
[data-agy-sidebar-mode="enhanced"] > [data-agy-keep-native-header="1"] {
  flex-shrink: 0;
}
#agy-sidebar-enhanced-root {
  display: flex;
  flex-direction: column;
  flex: 1 1 0%;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}
#agy-sidebar-enhanced-root[hidden] {
  display: none !important;
}
#agy-sidebar-native-toggle-root {
  position: absolute;
  right: var(--agy-sb-native-toggle-right, 12px);
  bottom: var(--agy-sb-native-toggle-bottom, 12px);
  z-index: 20;
  display: inline-flex;
  align-items: center;
  width: auto;
  box-sizing: border-box;
  pointer-events: auto;
}
#agy-sidebar-native-toggle-root[hidden] {
  display: none !important;
}
#agy-sidebar-modal-root {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: auto;
  -webkit-app-region: no-drag;
}
#agy-sidebar-menu-root {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  pointer-events: none;
  -webkit-app-region: no-drag;
}
#agy-sidebar-draft-target-root {
  display: block;
  width: 100%;
  box-sizing: border-box;
  margin-bottom: 6px;
  pointer-events: auto;
}
#agy-sidebar-draft-target-root[hidden] {
  display: none !important;
}
[data-testid="toggle-aux-sidebar"][data-agy-sq-hint="running"],
[role="tab"][data-agy-sq-hint="running"] {
  position: relative;
  box-shadow: inset 0 0 0 1.5px #0d9488;
}
[data-testid="toggle-aux-sidebar"][data-agy-sq-hint="unread"],
[role="tab"][data-agy-sq-hint="unread"] {
  position: relative;
  box-shadow: inset 0 0 0 1.5px #0d9488;
}
html[data-agy-theme="dark"] [data-testid="toggle-aux-sidebar"][data-agy-sq-hint],
html[data-agy-theme="dark"] [role="tab"][data-agy-sq-hint] {
  box-shadow: inset 0 0 0 1.5px #2dd4bf;
}
[data-testid="toggle-aux-sidebar"][data-agy-sq-hint]::after,
[role="tab"][data-agy-sq-hint]::after {
  content: "";
  position: absolute;
  top: 3px;
  right: 3px;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  border: 1.5px solid #0d9488;
  background: transparent;
  pointer-events: none;
}
html[data-agy-theme="dark"] [data-testid="toggle-aux-sidebar"][data-agy-sq-hint]::after,
html[data-agy-theme="dark"] [role="tab"][data-agy-sq-hint]::after {
  border-color: #2dd4bf;
}
[data-testid="toggle-aux-sidebar"][data-agy-sq-hint="running"]::after,
[role="tab"][data-agy-sq-hint="running"]::after {
  border-top-color: transparent;
  animation: agy-sb-host-sq-spin 1.2s linear infinite;
}
@keyframes agy-sb-host-sq-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  [data-testid="toggle-aux-sidebar"][data-agy-sq-hint="running"]::after,
  [role="tab"][data-agy-sq-hint="running"]::after {
    animation: none;
    border-top-color: inherit;
  }
}
${CONVERSATION_ACTIONS_HOST_CSS}
`;

/**
 * Shadow DOM stylesheet aligned with official Antigravity native sidebar design tokens,
 * line spacing, alignment, and 4-level indentation hierarchy (zero Gate 4 forbidden hex values).
 */
const THEME_TOKENS_CSS = `
[hidden] {
  display: none !important;
}

:host {
  --agy-sb-bg-panel: #101010;
  --agy-sb-bg-card: #191919;
  --agy-sb-bg-popover: #191919;
  --agy-sb-bg-subcard: rgba(255, 255, 255, 0.04);
  --agy-sb-bg-input: rgba(255, 255, 255, 0.06);
  --agy-sb-bg-control: rgba(255, 255, 255, 0.08);
  --agy-sb-bg-control-hover: rgba(255, 255, 255, 0.13);
  --agy-sb-bg-row-hover: rgba(255, 255, 255, 0.035);
  --agy-sb-bg-subtle-pill: rgba(255, 255, 255, 0.075);
  --agy-sb-border-panel: rgba(255, 255, 255, 0.10);
  --agy-sb-border-card: rgba(255, 255, 255, 0.09);
  --agy-sb-border-subcard: rgba(255, 255, 255, 0.12);
  --agy-sb-text-primary: #e4e4e7;
  --agy-sb-text-secondary: #a1a1aa;
  --agy-sb-text-muted: #91919a;
  --agy-sb-focus-ring: rgba(228, 228, 231, 0.45);
  --agy-sb-primary-bg: #e4e4e7;
  --agy-sb-primary-fg: #101010;
  --agy-sb-switch-track: rgba(255, 255, 255, 0.24);
  --agy-sb-switch-thumb: #f4f4f5;
  --agy-sb-text-warn: #fbbf24;
  --agy-sb-text-danger: #ff7b72;
  --agy-sb-shadow-popover: 0 8px 24px rgba(0, 0, 0, 0.36), 0 2px 6px rgba(0, 0, 0, 0.22);
  --agy-sb-shadow-panel: 0 18px 42px rgba(0, 0, 0, 0.48), 0 2px 10px rgba(0, 0, 0, 0.28);
}

:host([data-agy-theme="light"]),
:host-context([data-agy-theme="light"]) {
  --agy-sb-bg-panel: #ffffff;
  --agy-sb-bg-card: #ffffff;
  --agy-sb-bg-popover: #ffffff;
  --agy-sb-bg-subcard: rgba(10, 10, 12, 0.038);
  --agy-sb-bg-input: rgba(10, 10, 12, 0.04);
  --agy-sb-bg-control: rgba(10, 10, 12, 0.06);
  --agy-sb-bg-control-hover: rgba(10, 10, 12, 0.095);
  --agy-sb-bg-row-hover: rgba(10, 10, 12, 0.035);
  --agy-sb-bg-subtle-pill: rgba(10, 10, 12, 0.052);
  --agy-sb-border-panel: rgba(10, 10, 12, 0.08);
  --agy-sb-border-card: rgba(10, 10, 12, 0.10);
  --agy-sb-border-subcard: rgba(10, 10, 12, 0.12);
  --agy-sb-text-primary: #0a0a0c;
  --agy-sb-text-secondary: #3f3f46;
  --agy-sb-text-muted: #52525b;
  --agy-sb-focus-ring: rgba(24, 24, 27, 0.35);
  --agy-sb-primary-bg: #18181b;
  --agy-sb-primary-fg: #ffffff;
  --agy-sb-switch-track: rgba(10, 10, 12, 0.18);
  --agy-sb-switch-thumb: #ffffff;
  --agy-sb-text-warn: #9a5400;
  --agy-sb-text-danger: #b42318;
  --agy-sb-shadow-popover: 0 6px 20px rgba(15, 23, 42, 0.12), 0 1px 4px rgba(15, 23, 42, 0.06);
  --agy-sb-shadow-panel: 0 14px 36px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06);
}
`;

const MENU_CORE_CSS = `
.agy-sb-menu {
  margin: 0;
  padding: 5px;
  min-width: 192px;
  max-width: 244px;
  border-radius: 10px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--popover, var(--card, var(--ag-bg-card, var(--agy-sb-bg-popover))));
  color: var(--popover-foreground, var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary))));
  box-shadow: var(--agy-sb-shadow-popover);
  display: flex;
  flex-direction: column;
  gap: 2px;
  outline: none;
}

.agy-sb-menu[data-flyout="true"] {
  position: fixed;
  pointer-events: auto;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
  z-index: 1;
  animation: agy-sb-flyout-in-right 120ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.agy-sb-menu[data-flyout="true"][data-placement="inside"],
.agy-sb-menu[data-flyout="true"][data-placement="left"] {
  animation: agy-sb-flyout-in-left 120ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.agy-sb-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  border: none;
  background: transparent;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  text-align: left;
  padding: 5px 8px;
  border-radius: 7px;
  font-family: inherit;
  font-size: calc(var(--agy-sb-font-size, 13px) - 0.5px);
  line-height: 1.45;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.agy-sb-menu-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-menu-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

.agy-sb-menu-icon svg {
  width: 14px;
  height: 14px;
}

.agy-sb-menu-item:hover:not(:disabled),
.agy-sb-submenu-wrap[data-submenu-open="true"] > .agy-sb-menu-item {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
}

.agy-sb-menu-item[data-tone="danger"]:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.12);
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
}

.agy-sb-menu-item[data-tone="danger"]:hover:not(:disabled) .agy-sb-menu-icon {
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
}

.agy-sb-menu-item:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: -1px;
}

.agy-sb-menu-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-sb-menu-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
}

.agy-sb-submenu-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  position: relative;
}

.agy-sb-menu-chevron {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  transition: color 140ms ease;
}

.agy-sb-submenu-wrap[data-submenu-open="true"] > .agy-sb-menu-item .agy-sb-menu-chevron,
.agy-sb-submenu-wrap > .agy-sb-menu-item:hover .agy-sb-menu-chevron {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-submenu {
  display: none;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 5px;
  min-width: 176px;
  max-width: 256px;
  border-radius: 10px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--popover, var(--card, var(--ag-bg-card, var(--agy-sb-bg-popover))));
  color: var(--popover-foreground, var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary))));
  box-shadow: var(--agy-sb-shadow-popover);
  outline: none;
}

.agy-sb-submenu[data-flyout="true"] {
  position: fixed;
  pointer-events: auto;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
  z-index: 2;
}

.agy-sb-submenu[data-flyout="true"][data-submenu-open="true"] {
  display: flex;
  animation: agy-sb-flyout-in-right 110ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.agy-sb-submenu[data-flyout="true"][data-submenu-open="true"][data-placement="left"] {
  animation: agy-sb-flyout-in-left 110ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

@keyframes agy-sb-flyout-in-right {
  from {
    opacity: 0;
    transform: translateX(-4px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateX(0) scale(1);
  }
}

@keyframes agy-sb-flyout-in-left {
  from {
    opacity: 0;
    transform: translateX(4px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateX(0) scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .agy-sb-menu[data-flyout="true"],
  .agy-sb-submenu[data-flyout="true"] {
    animation: none !important;
  }
}
`;

const SHADOW_CSS = `
${THEME_TOKENS_CSS}
:host {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: var(--agy-sb-font-size, 13px);
  line-height: 1.45;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  background: var(--sidebar, transparent);
  box-sizing: border-box;
}

* {
  box-sizing: border-box;
}

.agy-sb-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding-top: var(--agy-sb-top-inset, 40px);
  overflow: hidden;
}

.agy-sb-header {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
  flex-shrink: 0;
}

.agy-sb-top-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 26px;
}

.agy-sb-title {
  flex: 1 1 auto;
  min-width: 0;
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.01em;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-toolbar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  min-width: 0;
}

.agy-sb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: calc(var(--agy-sb-font-size, 13px) - 1.5px);
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-btn-icon {
  position: relative;
  width: 26px;
  padding: 0;
}

.agy-sb-btn-icon[data-filter-active="true"]::after {
  content: "";
  position: absolute;
  top: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  box-shadow: 0 0 0 1.5px var(--sidebar, var(--ag-bg-panel, var(--agy-sb-bg-panel)));
  pointer-events: none;
}

.agy-sb-tooltip {
  position: absolute;
  top: calc(100% + 6px);
  left: 50%;
  transform: translateX(calc(-50% + var(--agy-sb-tooltip-shift, 0px)));
  z-index: 80;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  white-space: nowrap;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--popover, var(--ag-bg-card, var(--agy-sb-bg-popover)));
  color: var(--popover-foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  box-shadow: var(--agy-sb-shadow-popover);
  transition: opacity 120ms ease, visibility 120ms ease;
}

.agy-sb-btn[data-tooltip-align="end"] .agy-sb-tooltip {
  left: auto;
  right: 0;
  transform: translateX(var(--agy-sb-tooltip-shift, 0px));
}

.agy-sb-btn[data-tooltip-align="start"] .agy-sb-tooltip {
  left: 0;
  right: auto;
  transform: translateX(var(--agy-sb-tooltip-shift, 0px));
}

.agy-sb-btn:hover .agy-sb-tooltip,
.agy-sb-btn:focus-visible .agy-sb-tooltip {
  opacity: 1;
  visibility: visible;
}

.agy-sb-btn[aria-expanded="true"] .agy-sb-tooltip {
  opacity: 0;
  visibility: hidden;
}

.agy-sb-btn:hover:not(:disabled) {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  border-color: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-btn:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: -1px;
}

.agy-sb-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-sb-btn-danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
}

.agy-sb-search {
  width: 100%;
  min-height: 28px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  line-height: 1.35;
  outline: none;
  transition: border-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-search::placeholder {
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-search:focus {
  border-color: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
  flex-shrink: 0;
}

.agy-sb-nav-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  padding: 5px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  font-size: var(--agy-sb-font-size, 13px);
  line-height: 1.45;
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-nav-btn:hover {
  background: var(--sidebar-muted, var(--agy-sb-bg-row-hover));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-nav-btn[data-active="true"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-nav-btn:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: -2px;
}

.agy-sb-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.agy-sb-banner {
  margin: 6px 8px 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--card, var(--ag-bg-card, var(--agy-sb-bg-card)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  line-height: 1.4;
  flex-shrink: 0;
}

.agy-sb-banner[data-banner="toast"] {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.agy-sb-banner-text {
  flex: 1 1 auto;
  min-width: 0;
  word-break: break-word;
}

.agy-sb-dialog-title {
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  font-weight: 600;
  line-height: 1.35;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-banner[data-tone="warn"] {
  border-color: rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.1);
}

.agy-sb-banner[data-tone="error"] {
  border-color: rgba(239, 68, 68, 0.45);
  background: rgba(239, 68, 68, 0.1);
}

.agy-sb-banner-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.agy-sb-scroll-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.agy-sb-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px 8px 28px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.agy-sb-bottom-fade {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 32px;
  pointer-events: none;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    color-mix(in srgb, var(--sidebar, var(--background, var(--ag-bg-panel, var(--agy-sb-bg-panel)))) 55%, transparent) 55%,
    var(--sidebar, var(--background, var(--ag-bg-panel, var(--agy-sb-bg-panel)))) 100%
  );
  z-index: 2;
}

.agy-sb-pinned-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-bottom: 6px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
}

.agy-sb-footer {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  height: var(--agy-sb-footer-height, 52px);
  min-height: var(--agy-sb-footer-height, 52px);
  padding: 0 var(--agy-sb-footer-pad-right, 12px) 0 var(--agy-sb-footer-pad-left, 8px);
  border-top: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
  background: var(--sidebar, transparent);
  flex-shrink: 0;
}

.agy-sb-footer-settings-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.agy-sb-host-settings-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid transparent;
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-host-settings-btn svg {
  flex-shrink: 0;
  display: block;
}

.agy-sb-host-settings-btn:hover {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  border-color: var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-host-settings-btn:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: 1px;
}

.agy-sb-view-switch-group {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  user-select: none;
}

.agy-sb-view-switch-label {
  font-size: 11px;
  line-height: 1;
  font-weight: 500;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  white-space: nowrap;
  cursor: pointer;
  transition: color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-view-switch-label[data-active="true"] {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-view-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 32px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--agy-sb-switch-track);
  box-shadow: inset 0 0 0 1px var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-view-switch[aria-checked="true"] {
  background: var(--primary, var(--foreground, var(--ag-text-primary, var(--agy-sb-primary-bg))));
  box-shadow: inset 0 0 0 1px transparent;
}

.agy-sb-view-switch:hover {
  filter: brightness(1.06);
}

.agy-sb-view-switch:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: 2px;
}

.agy-sb-view-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--agy-sb-switch-thumb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24);
  pointer-events: none;
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-view-switch[aria-checked="true"] .agy-sb-view-switch-thumb {
  background: var(--primary-foreground, var(--background, var(--ag-bg-panel, var(--agy-sb-primary-fg))));
  transform: translateX(14px);
}

.agy-sb-footer-btn {
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 5px 8px 5px var(--agy-sb-footer-btn-pad-left, 8px);
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  font-size: var(--agy-sb-font-size, 13px);
  line-height: 1.45;
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-footer-btn:hover {
  background: var(--sidebar-muted, var(--agy-sb-bg-row-hover));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-footer-btn:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: -2px;
}

.agy-sb-group-wrap,
.agy-sb-project-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.agy-sb-project-wrap {
  transform-origin: top center;
}

.agy-sb-project-wrap[data-archiving],
.agy-sb-session-wrap[data-archiving] {
  pointer-events: none;
  will-change: opacity, transform, max-height;
  transition:
    opacity 160ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    max-height 200ms cubic-bezier(0.22, 1, 0.36, 1),
    margin-top 200ms cubic-bezier(0.22, 1, 0.36, 1),
    margin-bottom 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-project-wrap[data-archiving="archiving"][data-archive-phase="fading"],
.agy-sb-project-wrap[data-archiving="unarchiving"][data-archive-phase="fading"],
.agy-sb-session-wrap[data-archiving="archiving"][data-archive-phase="fading"],
.agy-sb-session-wrap[data-archiving="unarchiving"][data-archive-phase="fading"] {
  opacity: 0.42;
  transform: translateX(6px) scaleY(0.98);
}

.agy-sb-project-wrap[data-archiving="archiving"][data-archive-phase="collapsing"],
.agy-sb-project-wrap[data-archiving="unarchiving"][data-archive-phase="collapsing"],
.agy-sb-session-wrap[data-archiving="archiving"][data-archive-phase="collapsing"],
.agy-sb-session-wrap[data-archiving="unarchiving"][data-archive-phase="collapsing"] {
  opacity: 0;
  transform: translateX(12px) scaleY(0.92);
  max-height: 0;
  overflow: hidden;
  margin-top: 0;
  margin-bottom: 0;
}

@keyframes agy-sb-archive-enter {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.agy-sb-project-wrap[data-archive-entered="true"],
.agy-sb-session-wrap[data-archive-entered="true"] {
  animation: agy-sb-archive-enter 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes agy-sb-archive-count-pulse {
  0% {
    transform: scale(1);
  }
  45% {
    transform: scale(1.22);
  }
  100% {
    transform: scale(1);
  }
}

.agy-sb-archived-header .agy-sb-count[data-archive-pulse="true"],
.agy-sb-section-title .agy-sb-btn[data-archive-pulse="true"] {
  animation: agy-sb-archive-count-pulse 260ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-archiving-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2px));
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-worktree-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 2px 4px 4px 20px;
  padding: 4px 4px 5px;
  border-radius: 10px;
  border: 1px solid transparent;
  transition: border-color 140ms ease, background-color 140ms ease;
}

.agy-sb-worktree-wrap[data-depth="1"] {
  margin-left: 8px;
}

.agy-sb-worktree-wrap[data-has-active="true"],
.agy-sb-worktree-wrap[data-current-window="true"] {
  border-color: var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--sidebar-muted, var(--agy-sb-bg-row-hover));
}

.agy-sb-worktree-wrap .agy-sb-row[data-node-type="worktree"],
.agy-sb-worktree-wrap .agy-sb-row[data-node-type="archived-worktree"] {
  padding-left: 7px;
}

.agy-sb-worktree-wrap .agy-sb-session-list .agy-sb-row[data-node-type="session"] {
  padding-left: 29px;
}

.agy-sb-wt-home-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  opacity: 0.9;
}

.agy-sb-wt-time {
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2px));
  line-height: 1;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-session-wrap {
  display: flex;
  flex-direction: column;
  gap: 1px;
  transform-origin: top center;
}

.agy-sb-session-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.agy-sb-section-title {
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2px));
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  padding: 8px 8px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.agy-sb-section-title:first-child {
  padding-top: 2px;
}

.agy-sb-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  padding: 5px 8px;
  border-radius: 8px;
  font-size: var(--agy-sb-font-size, 13px);
  line-height: 1.45;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
  position: relative;
  border: 1px solid transparent;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-row[data-node-type="group"] {
  min-height: 28px;
  padding-top: 4px;
  padding-bottom: 4px;
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  line-height: 1.45;
  font-weight: 600;
}

.agy-sb-row[data-node-type="worktree"] {
  min-height: 28px;
  padding-top: 5px;
  padding-bottom: 5px;
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  line-height: 1.4;
  align-items: flex-start;
}

.agy-sb-row[data-node-type="project"] {
  font-weight: 500;
}

.agy-sb-row:hover {
  background: var(--sidebar-muted, var(--agy-sb-bg-row-hover));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-row[data-active="true"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border-color: transparent;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-weight: 500;
}

.agy-sb-row[data-running="true"],
.agy-sb-row[data-active="true"][data-running="true"] {
  border-color: rgba(59, 130, 246, 0.22);
}

.agy-sb-row[data-draft="true"] {
  border-style: dashed;
  border-color: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-row[data-dragging="true"] {
  opacity: 0.55;
  border-style: dashed;
  border-color: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-row[data-drop-position="before"]::before,
.agy-sb-row[data-drop-position="after"]::after {
  content: "";
  position: absolute;
  left: 8px;
  right: 8px;
  height: 2px;
  border-radius: 1px;
  background: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-row[data-drop-position="before"]::before {
  top: -1px;
}

.agy-sb-row[data-drop-position="after"]::after {
  bottom: -1px;
}

.agy-sb-row[data-drop-position="inside"] {
  border-color: var(--ring, var(--agy-sb-focus-ring));
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
}

.agy-sb-row[data-drop-position="forbidden"],
.agy-sb-drop-slot[data-drop-position="forbidden"],
.agy-sb-empty[data-drop-position="forbidden"] {
  border: 1px dashed rgba(239, 68, 68, 0.55);
  background: rgba(239, 68, 68, 0.08);
  cursor: not-allowed;
}

.agy-sb-indent-0 {
  padding-left: 8px;
}

.agy-sb-indent-1 {
  padding-left: 20px;
}

.agy-sb-indent-2 {
  padding-left: 32px;
}

.agy-sb-indent-3 {
  padding-left: 44px;
}

.agy-sb-row[data-node-type="session"].agy-sb-indent-1 {
  padding-left: 30px;
}

.agy-sb-row[data-node-type="session"].agy-sb-indent-2 {
  padding-left: 42px;
}

.agy-sb-row[data-node-type="session"].agy-sb-indent-3 {
  padding-left: 54px;
}

.agy-sb-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  transition: transform 140ms ease;
}

.agy-sb-caret svg {
  transition: transform 140ms ease;
}

.agy-sb-caret[data-expanded="true"] svg {
  transform: rotate(90deg);
}

.agy-sb-node-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-entity-emoji {
  font-size: calc(var(--agy-sb-font-size, 13px) - 0.5px);
  line-height: 1;
}

.agy-sb-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.45;
}

.agy-sb-branch-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 120px;
  height: 18px;
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2.5px));
  line-height: 1;
  flex-shrink: 1;
  min-width: 0;
}

.agy-sb-branch-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.85;
}

.agy-sb-branch-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-wt-stack {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.agy-sb-wt-title-line {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.agy-sb-wt-branch {
  font-size: calc(var(--agy-sb-font-size, 13px) - 0.5px);
  font-weight: 500;
  line-height: 1.35;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.agy-sb-wt-subpath {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2.5px));
  line-height: 1.3;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-tag {
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-size: max(9.5px, calc(var(--agy-sb-font-size, 13px) - 3px));
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-tag[data-tone="accent"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border-color: transparent;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-count {
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2px));
  line-height: 1;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-meta-idle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  transition: opacity 120ms ease;
}

.agy-sb-row[data-node-type="worktree"] .agy-sb-caret,
.agy-sb-row[data-node-type="worktree"] .agy-sb-node-icon {
  margin-top: 2px;
}

.agy-sb-tree-children {
  display: flex;
  flex-direction: column;
  gap: 1px;
  position: relative;
}

.agy-sb-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  margin-left: auto;
}

.agy-sb-subpath {
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2.5px));
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 1;
}

.agy-sb-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 18px;
  min-width: 18px;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2.5px));
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-badge[data-tone="accent"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border-color: transparent;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-weight: 500;
}

.agy-sb-badge[data-tone="warn"] {
  border-color: rgba(245, 158, 11, 0.45);
  color: var(--ag-text-warn, var(--agy-sb-text-warn));
}

.agy-sb-badge[data-tone="danger"] {
  border-color: rgba(239, 68, 68, 0.45);
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
}

.agy-sb-running-ring {
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  padding: 1.5px;
  pointer-events: none;
  overflow: hidden;
  z-index: 1;
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  mask-composite: exclude;
}

.agy-sb-running-ring::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 520px;
  height: 520px;
  margin-left: -260px;
  margin-top: -260px;
  background: conic-gradient(
    from 0deg,
    transparent 0deg,
    transparent 215deg,
    rgba(37, 99, 235, 0.24) 265deg,
    rgba(37, 99, 235, 0.88) 325deg,
    var(--agy-sb-ring-running, #2563eb) 348deg,
    transparent 360deg
  );
  will-change: transform;
  animation: agy-sb-running-orbit 2.4s linear infinite;
}

:host([data-agy-theme="dark"]) .agy-sb-running-ring::before,
:host-context([data-agy-theme="dark"]) .agy-sb-running-ring::before {
  background: conic-gradient(
    from 0deg,
    transparent 0deg,
    transparent 215deg,
    rgba(96, 165, 250, 0.24) 265deg,
    rgba(96, 165, 250, 0.88) 325deg,
    #60a5fa 348deg,
    transparent 360deg
  );
}

.agy-sb-running-ring[data-paused="true"]::before,
.agy-sb-ring-needs-approval[data-paused="true"] {
  animation-play-state: paused;
}

.agy-sb-ring-needs-approval {
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  border: 1.5px solid #b45309;
  pointer-events: none;
  z-index: 1;
  animation: agy-sb-approval-breathe 1.8s ease-in-out infinite;
}

:host([data-agy-theme="dark"]) .agy-sb-ring-needs-approval,
:host-context([data-agy-theme="dark"]) .agy-sb-ring-needs-approval {
  border-color: #fbbf24;
}

.agy-sb-ring-error {
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  border: 1.5px solid var(--ag-text-danger, var(--agy-sb-text-danger));
  pointer-events: none;
  z-index: 1;
  animation: agy-sb-error-enter 180ms cubic-bezier(0.16, 1, 0.3, 1) 1;
}

.agy-sb-state-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.agy-sb-state-glyph[data-state="needs_approval"] {
  color: #b45309;
}

:host([data-agy-theme="dark"]) .agy-sb-state-glyph[data-state="needs_approval"],
:host-context([data-agy-theme="dark"]) .agy-sb-state-glyph[data-state="needs_approval"] {
  color: #fbbf24;
}

.agy-sb-state-glyph[data-state="running"] {
  color: #2563eb;
}

:host([data-agy-theme="dark"]) .agy-sb-state-glyph[data-state="running"],
:host-context([data-agy-theme="dark"]) .agy-sb-state-glyph[data-state="running"] {
  color: #60a5fa;
}

.agy-sb-state-glyph[data-state="error"] {
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
}

.agy-sb-state-glyph[data-state="done"] {
  color: #15803d;
  animation: agy-sb-done-fade 220ms cubic-bezier(0.16, 1, 0.3, 1) 1;
}

:host([data-agy-theme="dark"]) .agy-sb-state-glyph[data-state="done"],
:host-context([data-agy-theme="dark"]) .agy-sb-state-glyph[data-state="done"] {
  color: #4ade80;
}

.agy-sb-approval-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  flex-shrink: 0;
  color: #ffffff;
  background: #b45309;
}

:host([data-agy-theme="dark"]) .agy-sb-approval-badge,
:host-context([data-agy-theme="dark"]) .agy-sb-approval-badge {
  color: #18181b;
  background: #fbbf24;
}

.agy-sb-row[data-ring-state="idle"] {
  transition: background-color 140ms ease, border-color 140ms ease;
}

@keyframes agy-sb-running-orbit {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes agy-sb-approval-breathe {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.65;
  }
}

@keyframes agy-sb-error-enter {
  from {
    opacity: 0;
    transform: scale(0.985);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes agy-sb-done-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.agy-sb-wt-dirty-banner {
  margin: 4px 8px 6px 24px;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid rgba(180, 83, 9, 0.35);
  background: rgba(180, 83, 9, 0.08);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.9em;
}

:host([data-agy-theme="dark"]) .agy-sb-wt-dirty-banner,
:host-context([data-agy-theme="dark"]) .agy-sb-wt-dirty-banner {
  border-color: rgba(251, 191, 36, 0.4);
  background: rgba(251, 191, 36, 0.1);
}

.agy-sb-wt-dirty-title {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  line-height: 1.35;
}

.agy-sb-wt-dirty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.agy-sb-advanced-details {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 2px;
}

.agy-sb-advanced-toggle {
  align-self: flex-start;
  border: 0;
  background: transparent;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font: inherit;
  font-size: 0.9em;
  padding: 2px 0;
  cursor: pointer;
}

.agy-sb-advanced-toggle:hover {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-preview-path {
  font-size: 0.86em;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  word-break: break-all;
}

.agy-sb-bg-transcript {
  margin: 6px 8px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 320px;
  overflow: hidden;
}

.agy-sb-bg-transcript-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.agy-sb-bg-transcript-title {
  font-weight: 600;
  font-size: 0.95em;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-bg-transcript-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  max-height: 200px;
  padding-right: 2px;
}

.agy-sb-bg-msg {
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--card, var(--ag-bg-card, transparent));
  font-size: 0.9em;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}

.agy-sb-bg-msg[data-role="user"] {
  border-left: 2px solid #2563eb;
}

.agy-sb-bg-handoff {
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(21, 128, 61, 0.35);
  background: rgba(21, 128, 61, 0.08);
  font-size: 0.9em;
  line-height: 1.4;
}

@media (prefers-reduced-motion: reduce) {
  .agy-sb-running-ring::before {
    animation: none;
    display: none;
  }

  .agy-sb-ring-needs-approval {
    animation: none;
    border-left-width: 2px;
  }

  .agy-sb-ring-error,
  .agy-sb-state-glyph[data-state="done"],
  .agy-sb-sq-ring[data-sq-state="running"] {
    animation: none;
  }

  .agy-sb-row[data-ring-state="needs_approval"] {
    border-left: 2px solid #b45309;
  }

  .agy-sb-row[data-running="true"],
  .agy-sb-row[data-active="true"][data-running="true"] {
    border-color: #2563eb;
    box-shadow: inset 0 0 0 1px rgba(37, 99, 235, 0.25);
  }

  .agy-sb-project-wrap,
  .agy-sb-session-wrap {
    transition: none;
  }

  .agy-sb-project-wrap[data-archiving],
  .agy-sb-session-wrap[data-archiving] {
    transition: none;
    transform: none;
  }

  .agy-sb-project-wrap[data-archive-entered="true"],
  .agy-sb-session-wrap[data-archive-entered="true"],
  .agy-sb-archived-header .agy-sb-count[data-archive-pulse="true"],
  .agy-sb-section-title .agy-sb-btn[data-archive-pulse="true"] {
    animation: none;
  }
}

.agy-sb-pin-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  flex-shrink: 0;
}

.agy-sb-cli-badge,
.agy-sb-swarm-worker-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  color: var(--muted-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0.03em;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-session-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  transition: opacity 120ms ease;
}

.agy-sb-time {
  font-size: max(10px, calc(var(--agy-sb-font-size, 13px) - 2px));
  line-height: 1;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.agy-sb-unread-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--ag-unread-blue, #3b82f6);
  box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.18);
  flex-shrink: 0;
}

.agy-sb-sq-ring {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
  border-radius: 999px;
  border: 1.5px solid #0d9488;
  background: transparent;
  flex-shrink: 0;
  box-sizing: border-box;
}

:host([data-agy-theme="dark"]) .agy-sb-sq-ring,
:host-context([data-agy-theme="dark"]) .agy-sb-sq-ring {
  border-color: #2dd4bf;
}

.agy-sb-sq-ring[data-sq-state="running"] {
  border-top-color: transparent;
  animation: agy-sb-running-orbit 1.1s linear infinite;
}

.agy-sb-sq-ring[data-sq-state="running"][data-paused="true"] {
  animation-play-state: paused;
}

.agy-sb-sq-ring[data-has-main-unread="true"] .agy-sb-unread-dot {
  width: 5px;
  height: 5px;
  box-shadow: none;
}

.agy-sb-sq-jump-btn {
  color: #0d9488;
}

:host([data-agy-theme="dark"]) .agy-sb-sq-jump-btn,
:host-context([data-agy-theme="dark"]) .agy-sb-sq-jump-btn {
  color: #2dd4bf;
}

.agy-sb-sq-jump-inline {
  display: none;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid rgba(13, 148, 136, 0.45);
  border-radius: 5px;
  background: transparent;
  color: #0d9488;
  cursor: pointer;
  flex-shrink: 0;
}

:host([data-agy-theme="dark"]) .agy-sb-sq-jump-inline,
:host-context([data-agy-theme="dark"]) .agy-sb-sq-jump-inline {
  border-color: rgba(45, 212, 191, 0.45);
  color: #2dd4bf;
}

@media (hover: none), (max-width: 600px), (max-height: 560px) {
  .agy-sb-sq-jump-inline {
    display: inline-flex;
  }
}

:host([data-agy-compact-viewport="true"]) .agy-sb-sq-jump-inline,
:host([data-agy-short-viewport="true"]) .agy-sb-sq-jump-inline,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-sq-jump-inline,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-sq-jump-inline {
  display: inline-flex;
}

.agy-sb-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  opacity: 0;
  pointer-events: none;
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 2;
  padding: 1px 2px 1px 8px;
  border-radius: 6px;
  background-color: var(--sidebar, var(--background, var(--ag-bg-panel, var(--agy-sb-bg-panel))));
  background-image: linear-gradient(
    var(--sidebar-muted, var(--agy-sb-bg-row-hover)),
    var(--sidebar-muted, var(--agy-sb-bg-row-hover))
  );
  box-shadow: -10px 0 10px -2px var(--sidebar, var(--background, var(--ag-bg-panel, var(--agy-sb-bg-panel))));
  transition: opacity 120ms ease;
}

.agy-sb-row[data-active="true"] .agy-sb-row-actions {
  background-color: var(--sidebar, var(--background, var(--ag-bg-panel, var(--agy-sb-bg-panel))));
  background-image: linear-gradient(
    var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control))),
    var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)))
  );
  box-shadow: -10px 0 10px -2px var(--sidebar, var(--background, var(--ag-bg-panel, var(--agy-sb-bg-panel))));
}

.agy-sb-row[data-menu-open="true"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
}

.agy-sb-row[data-menu-open="true"] .agy-sb-icon-btn[aria-expanded="true"] {
  background: var(--agy-sb-bg-control-hover);
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-row:hover .agy-sb-row-actions,
.agy-sb-row:focus-within .agy-sb-row-actions,
.agy-sb-row[data-menu-open="true"] .agy-sb-row-actions {
  opacity: 1;
  pointer-events: auto;
}

.agy-sb-row:hover .agy-sb-session-status,
.agy-sb-row:focus-within .agy-sb-session-status,
.agy-sb-row[data-menu-open="true"] .agy-sb-session-status,
.agy-sb-row:hover .agy-sb-meta-idle,
.agy-sb-row:focus-within .agy-sb-meta-idle,
.agy-sb-row[data-menu-open="true"] .agy-sb-meta-idle {
  opacity: 0;
}

.agy-sb-row[data-dragging="true"] {
  cursor: grabbing;
}

.agy-sb-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms ease, color 140ms ease;
}

.agy-sb-icon-btn[data-pinned="true"] {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-btn:hover:not(:disabled) {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-btn:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: -1px;
}

.agy-sb-icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.agy-sb-drop-slot {
  min-height: 40px;
  border: 1px dashed var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-size: 11.5px;
  margin: 2px 0;
}

.agy-sb-drop-slot[data-slot="ungrouped"] {
  display: none;
  min-height: 44px;
}

.agy-sb-body[data-dragging-type="project"][data-dragging-grouped-project="true"] .agy-sb-drop-slot[data-slot="ungrouped"] {
  display: flex;
}

.agy-sb-drop-slot[data-slot="archived"] {
  display: none;
  min-height: 36px;
  margin: 4px 8px 4px 20px;
}

.agy-sb-body[data-dragging-type="project"][data-dragging-archived-project="false"] .agy-sb-drop-slot[data-slot="archived"] {
  display: flex;
}

.agy-sb-drop-slot[data-drop-position="inside"] {
  border-color: var(--ring, var(--agy-sb-focus-ring));
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-archived-section {
  margin-top: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.agy-sb-archived-header {
  font-weight: 600;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-archived-wt-proj {
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
  user-select: none;
}

.agy-sb-checkbox-row input[type="checkbox"] {
  margin: 0;
  accent-color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-field-hint {
  font-size: 11px;
  line-height: 1.35;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  word-break: break-all;
}

.agy-sb-field-error {
  font-size: 11px;
  line-height: 1.35;
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
  word-break: break-word;
}

.agy-sb-drop-slot[data-slot="empty-group"] {
  margin: 2px 8px 2px 20px;
}

.agy-sb-empty {
  padding: 6px 8px;
  font-size: calc(var(--agy-sb-font-size, 13px) - 1px);
  line-height: 1.4;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-empty[data-depth="1"] {
  padding-left: 31px;
}

.agy-sb-empty[data-depth="2"] {
  padding-left: 43px;
}

.agy-sb-empty[data-depth="3"] {
  padding-left: 55px;
}

.agy-sb-worktree-wrap .agy-sb-empty,
.agy-sb-worktree-wrap .agy-sb-empty[data-depth] {
  padding-left: 30px;
}

${MENU_CORE_CSS}

.agy-sb-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agy-sb-field-label {
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

.agy-sb-select {
  width: 100%;
  height: 28px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 12px;
  line-height: 1.35;
  outline: none;
}

.agy-sb-path-readonly {
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.35;
  word-break: break-all;
}

.agy-sb-icon-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px;
  border-radius: 7px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
}

.agy-sb-icon-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.agy-sb-icon-picker-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-icon-picker-grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 3px;
}

.agy-sb-icon-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.agy-sb-icon-cell:hover:not(:disabled) {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-cell[data-selected="true"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border-color: var(--ring, var(--agy-sb-focus-ring));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-custom-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.agy-sb-icon-custom-row .agy-sb-search {
  flex: 1 1 auto;
  min-width: 0;
  width: auto;
}

.agy-sb-icon-custom-row .agy-sb-btn {
  flex-shrink: 0;
  white-space: nowrap;
}

.agy-sidebar-shortcut-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--muted, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  color: var(--foreground, var(--ag-text-primary, currentColor));
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

@media (max-width: 600px), (max-height: 560px) {
  .agy-sb-row-actions {
    position: static;
    transform: none;
    opacity: 1;
    pointer-events: auto;
    background: transparent;
    background-image: none;
    box-shadow: none;
    padding: 0;
    margin-left: auto;
  }
  .agy-sb-row:hover .agy-sb-session-status,
  .agy-sb-row:focus-within .agy-sb-session-status,
  .agy-sb-row[data-menu-open="true"] .agy-sb-session-status,
  .agy-sb-row:hover .agy-sb-meta-idle,
  .agy-sb-row:focus-within .agy-sb-meta-idle,
  .agy-sb-row[data-menu-open="true"] .agy-sb-meta-idle {
    opacity: 1;
  }
  .agy-sb-icon-btn {
    min-width: 32px;
    min-height: 32px;
    width: 32px;
    height: 32px;
  }
  .agy-sb-row {
    min-height: 36px;
    gap: 6px;
  }
  .agy-sb-btn,
  .agy-sb-nav-btn,
  .agy-sb-footer-btn,
  .agy-sb-menu-item {
    min-height: 32px;
  }
  .agy-sb-wt-stack,
  .agy-sb-wt-title-line,
  .agy-sb-wt-branch,
  .agy-sb-wt-subpath {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .agy-sb-footer {
    padding-bottom: max(8px, var(--ag-safe-bottom, 36px));
  }
}

:host([data-agy-compact-viewport="true"]) .agy-sb-row-actions,
:host([data-agy-short-viewport="true"]) .agy-sb-row-actions,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row-actions,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-row-actions {
  position: static;
  transform: none;
  opacity: 1;
  pointer-events: auto;
  background: transparent;
  background-image: none;
  box-shadow: none;
  padding: 0;
  margin-left: auto;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-row:hover .agy-sb-session-status,
:host([data-agy-compact-viewport="true"]) .agy-sb-row:focus-within .agy-sb-session-status,
:host([data-agy-compact-viewport="true"]) .agy-sb-row[data-menu-open="true"] .agy-sb-session-status,
:host([data-agy-compact-viewport="true"]) .agy-sb-row:hover .agy-sb-meta-idle,
:host([data-agy-compact-viewport="true"]) .agy-sb-row:focus-within .agy-sb-meta-idle,
:host([data-agy-compact-viewport="true"]) .agy-sb-row[data-menu-open="true"] .agy-sb-meta-idle,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row:hover .agy-sb-session-status,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row:focus-within .agy-sb-session-status,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row[data-menu-open="true"] .agy-sb-session-status,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row:hover .agy-sb-meta-idle,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row:focus-within .agy-sb-meta-idle,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row[data-menu-open="true"] .agy-sb-meta-idle {
  opacity: 1;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-icon-btn,
:host([data-agy-short-viewport="true"]) .agy-sb-icon-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-icon-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-icon-btn {
  min-width: 32px;
  min-height: 32px;
  width: 32px;
  height: 32px;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-row,
:host([data-agy-short-viewport="true"]) .agy-sb-row,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-row,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-row {
  min-height: 36px;
  gap: 6px;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-btn,
:host([data-agy-compact-viewport="true"]) .agy-sb-nav-btn,
:host([data-agy-compact-viewport="true"]) .agy-sb-footer-btn,
:host([data-agy-compact-viewport="true"]) .agy-sb-menu-item,
:host([data-agy-short-viewport="true"]) .agy-sb-btn,
:host([data-agy-short-viewport="true"]) .agy-sb-nav-btn,
:host([data-agy-short-viewport="true"]) .agy-sb-footer-btn,
:host([data-agy-short-viewport="true"]) .agy-sb-menu-item,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-nav-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-footer-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-menu-item,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-nav-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-footer-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-menu-item {
  min-height: 32px;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-btn-icon,
:host([data-agy-short-viewport="true"]) .agy-sb-btn-icon,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-btn-icon,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-btn-icon {
  min-width: 32px;
  width: 32px;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-wt-stack,
:host([data-agy-compact-viewport="true"]) .agy-sb-wt-title-line,
:host([data-agy-compact-viewport="true"]) .agy-sb-wt-branch,
:host([data-agy-compact-viewport="true"]) .agy-sb-wt-subpath,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-wt-stack,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-wt-title-line,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-wt-branch,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-wt-subpath {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-footer,
:host([data-agy-short-viewport="true"]) .agy-sb-footer,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-footer,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-footer {
  padding-bottom: max(8px, var(--ag-safe-bottom, 36px));
}

.agy-sb-fork-badge,
.agy-sb-wt-native-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  color: var(--muted-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-sb-fork-badge {
  cursor: pointer;
}

.agy-sb-fork-badge:hover {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  border-color: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-customize-wrap {
  position: relative;
}

.agy-sb-customize-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 8px;
  left: 8px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  max-height: calc(100vh - 120px - var(--ag-safe-bottom, 36px));
  overflow-y: auto;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--popover, var(--ag-bg-card, var(--agy-sb-bg-popover)));
  color: var(--popover-foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  box-shadow: var(--agy-sb-shadow-popover);
}

.agy-sb-customize-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
}

.agy-sb-customize-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.agy-sb-customize-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--muted-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

.agy-sb-customize-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.agy-sb-customize-pill {
  appearance: none;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: transparent;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  border-radius: 5px;
  padding: 4px 8px;
  font-size: 11px;
  line-height: 1.2;
  cursor: pointer;
}

.agy-sb-customize-pill[aria-pressed="true"],
.agy-sb-customize-pill[data-active="true"] {
  background: var(--accent, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border-color: var(--ring, var(--agy-sb-focus-ring));
  font-weight: 600;
}

.agy-sb-customize-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  cursor: pointer;
}

.agy-sb-customize-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
}

.agy-sb-customize-action-btn {
  width: 100%;
  justify-content: flex-start;
  gap: 6px;
  padding: 5px 8px;
}

.agy-sb-customize-action-btn[data-loading="true"] svg {
  animation: agy-sb-spin 700ms linear infinite;
}

@keyframes agy-sb-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .agy-sb-tooltip {
    transition: none;
  }
  .agy-sb-customize-action-btn[data-loading="true"] svg {
    animation: none;
  }
}

.agy-sb-status-group {
  display: flex;
  flex-direction: column;
  margin-bottom: 6px;
}

.agy-sb-status-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 10px 3px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

:host([data-agy-compact-viewport="true"]) .agy-sb-customize-pill,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-customize-pill {
  min-height: 28px;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-customize-popover,
:host([data-agy-short-viewport="true"]) .agy-sb-customize-popover,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-customize-popover,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-customize-popover {
  max-height: calc(100vh - 96px - var(--ag-safe-bottom, 36px));
}
.agy-sb-sq-jump-inline:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: 1px;
}
${CONVERSATION_ACTIONS_SHADOW_CSS}
`;

const NATIVE_TOGGLE_SHADOW_CSS = `
${THEME_TOKENS_CSS}
:host {
  display: inline-flex;
  align-items: center;
  width: auto;
  box-sizing: border-box;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
}

* {
  box-sizing: border-box;
}

.agy-sb-native-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.agy-sb-host-settings-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 7px;
  border: 1px solid transparent;
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-host-settings-btn svg {
  flex-shrink: 0;
  display: block;
}

.agy-sb-host-settings-btn:hover {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  border-color: var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-host-settings-btn:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: 1px;
}

.agy-sb-view-switch-group {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  user-select: none;
}

.agy-sb-view-switch-label {
  font-size: 11px;
  line-height: 1;
  font-weight: 500;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  white-space: nowrap;
  cursor: pointer;
  transition: color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-view-switch-label[data-active="true"] {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-view-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 32px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--agy-sb-switch-track);
  box-shadow: inset 0 0 0 1px var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-view-switch[aria-checked="true"] {
  background: var(--primary, var(--foreground, var(--ag-text-primary, var(--agy-sb-primary-bg))));
  box-shadow: inset 0 0 0 1px transparent;
}

.agy-sb-view-switch:hover {
  filter: brightness(1.06);
}

.agy-sb-view-switch:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: 2px;
}

.agy-sb-view-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--agy-sb-switch-thumb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24);
  pointer-events: none;
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-sb-view-switch[aria-checked="true"] .agy-sb-view-switch-thumb {
  background: var(--primary-foreground, var(--background, var(--ag-bg-panel, var(--agy-sb-primary-fg))));
  transform: translateX(14px);
}
`;

const MODAL_SHADOW_CSS = `
${THEME_TOKENS_CSS}
:host {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: 13px;
  line-height: 1.45;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  -webkit-app-region: no-drag;
  box-sizing: border-box;
}

* {
  box-sizing: border-box;
}

.agy-sb-modal-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.56);
}

.agy-sb-modal-dialog {
  width: min(560px, calc(100vw - 32px));
  max-height: min(calc(100vh - 32px), 720px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid var(--border, var(--ag-border-panel, var(--agy-sb-border-panel)));
  background: var(--popover, var(--card, var(--ag-bg-panel, var(--agy-sb-bg-panel))));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  box-shadow: var(--agy-sb-shadow-panel);
  user-select: text;
}

.agy-sb-modal-dialog[data-dialog="new-group"] {
  width: min(440px, calc(100vw - 32px));
}

.agy-sb-modal-dialog[data-dialog="new-worktree"] {
  width: min(460px, calc(100vw - 32px));
}

.agy-sb-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 14px;
  border-bottom: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  flex-shrink: 0;
}

.agy-sb-modal-title-wrap {
  min-width: 0;
  flex: 1 1 auto;
}

.agy-sb-modal-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-modal-desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-modal-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms ease, color 140ms ease;
}

.agy-sb-modal-close:hover:not(:disabled) {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-modal-close:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.agy-sb-modal-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 20px 0;
  border-bottom: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  flex-shrink: 0;
}

.agy-sb-modal-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px 9px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: color 140ms ease, border-color 140ms ease;
}

.agy-sb-modal-tab:hover:not(:disabled) {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-modal-tab[data-active="true"] {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  border-bottom-color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-weight: 600;
}

.agy-sb-modal-tab:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-sb-modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.agy-sb-modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px;
  border-top: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  flex-shrink: 0;
}

.agy-sb-modal-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.agy-sb-modal-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.agy-sb-modal-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

.agy-sb-modal-input,
.agy-sb-modal-select {
  width: 100%;
  height: 34px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 13px;
  line-height: 1.4;
  outline: none;
  transition: border-color 140ms ease;
}

.agy-sb-modal-input::placeholder {
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-modal-input:focus,
.agy-sb-modal-select:focus {
  border-color: var(--ring, var(--agy-sb-focus-ring));
}

.agy-sb-modal-input:disabled,
.agy-sb-modal-select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.agy-sb-modal-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
}

.agy-sb-modal-advanced-toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  padding: 2px 0;
  cursor: pointer;
  transition: color 140ms ease;
}

.agy-sb-modal-advanced-toggle:hover {
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-modal-advanced-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
}

.agy-sb-modal-advanced-body[hidden],
.agy-sb-modal-path-preview[hidden],
.agy-sb-field-error[hidden],
.agy-sb-modal-btn[hidden] {
  display: none !important;
}

.agy-sb-modal-hint {
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  word-break: break-all;
}

.agy-sb-modal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
}

.agy-sb-modal-btn:hover:not(:disabled) {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
}

.agy-sb-modal-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-sb-modal-btn-primary {
  background: var(--primary, var(--foreground, var(--ag-text-primary, var(--agy-sb-primary-bg))));
  color: var(--primary-foreground, var(--background, var(--ag-bg-panel, var(--agy-sb-primary-fg))));
  border-color: transparent;
  font-weight: 600;
}

.agy-sb-modal-btn-primary:hover:not(:disabled) {
  opacity: 0.9;
  background: var(--primary, var(--foreground, var(--ag-text-primary, var(--agy-sb-primary-bg))));
}

.agy-sb-modal-btn-mini {
  height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
  border-radius: 6px;
}

.agy-sb-modal-banner {
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  font-size: 12px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agy-sb-modal-banner[data-tone="warn"] {
  border-color: rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.1);
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-modal-banner[data-tone="error"] {
  border-color: rgba(239, 68, 68, 0.48);
  background: rgba(239, 68, 68, 0.12);
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
}

.agy-sb-modal-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.agy-sb-modal-path-preview {
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px dashed var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  word-break: break-all;
}

.agy-sb-modal-path-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.agy-sb-modal-path-row > .agy-sb-modal-input {
  flex: 1 1 auto;
  min-width: 0;
}

.agy-sb-modal-path-row > .agy-sb-modal-btn {
  flex-shrink: 0;
  white-space: nowrap;
}

.agy-sb-modal-browser {
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  border-radius: 8px;
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.agy-sb-modal-browser-shortcuts {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
}

.agy-sb-modal-browser-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.agy-sb-modal-browser-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.agy-sb-modal-browser-row > .agy-sb-modal-browser-item {
  flex: 1 1 auto;
  min-width: 0;
}

.agy-sb-modal-browser-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-modal-browser-badge {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 500;
  background: var(--secondary, var(--agy-sb-bg-subtle-pill));
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

.agy-sb-modal-browser-enter {
  flex-shrink: 0;
  padding: 4px 7px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
  font-size: 11px;
  cursor: pointer;
}

.agy-sb-modal-browser-enter:hover {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-modal-browser-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  font-size: 11.5px;
}

.agy-sb-modal-browser-path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
}

.agy-sb-modal-browser-list {
  max-height: 150px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 4px;
  gap: 2px;
}

.agy-sb-modal-browser-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.agy-sb-modal-browser-item:hover {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
}

.agy-sb-modal-browser-item[data-selected="true"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  font-weight: 600;
}

.agy-sb-modal-browser-empty {
  padding: 12px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-modal-progress {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--muted, var(--ag-bg-subcard, var(--agy-sb-bg-subcard)));
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.agy-sb-modal-progress-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
}

.agy-sb-icon-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.agy-sb-icon-picker-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground, var(--ag-text-muted, var(--agy-sb-text-muted)));
}

.agy-sb-icon-picker-grid {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 3px;
}

.agy-sb-icon-cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--secondary-foreground, var(--ag-text-secondary, var(--agy-sb-text-secondary)));
  cursor: pointer;
  font-size: 13px;
  line-height: 1;
}

.agy-sb-icon-cell:hover:not(:disabled) {
  background: var(--sidebar-secondary, var(--ag-accent-bg-hover, var(--agy-sb-bg-control-hover)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-cell[data-selected="true"] {
  background: var(--sidebar-secondary, var(--ag-accent-bg, var(--agy-sb-bg-control)));
  border-color: var(--ring, var(--agy-sb-focus-ring));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
}

.agy-sb-icon-custom-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.agy-sb-icon-custom-row .agy-sb-search {
  flex: 1 1 auto;
  min-width: 0;
  width: auto;
}

.agy-sb-icon-custom-row .agy-sb-btn {
  flex-shrink: 0;
  white-space: nowrap;
}

.agy-sb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-card, var(--agy-sb-border-card)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 11.5px;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
}

.agy-sb-search {
  width: 100%;
  height: 30px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, var(--ag-border-subcard, var(--agy-sb-border-subcard)));
  background: var(--muted, var(--ag-bg-input, var(--agy-sb-bg-input)));
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  font-size: 12px;
  outline: none;
}

.agy-sb-search:focus-visible,
.agy-sb-modal-btn:focus-visible,
.agy-sb-modal-close:focus-visible,
.agy-sb-modal-tab:focus-visible,
.agy-sb-modal-browser-item:focus-visible,
.agy-sb-modal-browser-enter:focus-visible,
.agy-sb-icon-cell:focus-visible {
  outline: 2px solid var(--ring, var(--agy-sb-focus-ring));
  outline-offset: 1px;
}

.agy-sb-field-error {
  color: var(--ag-text-danger, var(--agy-sb-text-danger));
  font-size: 12px;
  line-height: 1.4;
}

@media (prefers-reduced-motion: reduce) {
  .agy-sb-modal-close,
  .agy-sb-modal-tab,
  .agy-sb-modal-input,
  .agy-sb-modal-select,
  .agy-sb-modal-btn {
    transition: none;
  }
}

@media (max-width: 600px), (max-height: 560px) {
  .agy-sb-modal-backdrop {
    padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
  }
  .agy-sb-modal-dialog,
  .agy-sb-modal-dialog[data-dialog="new-group"] {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  }
  .agy-sb-modal-header {
    padding: 12px 14px 10px;
  }
  .agy-sb-modal-body {
    padding: 12px 14px;
  }
  .agy-sb-modal-footer {
    padding: 10px 14px;
    gap: 8px;
    flex-wrap: wrap;
  }
  .agy-sb-modal-close,
  .agy-sb-modal-tab {
    min-height: 32px;
    height: auto;
  }
  .agy-sb-modal-btn {
    min-height: 36px;
    height: auto;
  }
}

:host([data-agy-compact-viewport="true"]) .agy-sb-modal-backdrop,
:host([data-agy-short-viewport="true"]) .agy-sb-modal-backdrop,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-backdrop,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-backdrop {
  padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-modal-dialog,
:host([data-agy-compact-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-group"],
:host([data-agy-compact-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-worktree"],
:host([data-agy-short-viewport="true"]) .agy-sb-modal-dialog,
:host([data-agy-short-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-group"],
:host([data-agy-short-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-worktree"],
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-dialog,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-group"],
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-worktree"],
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-dialog,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-group"],
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-dialog[data-dialog="new-worktree"] {
  width: calc(100vw - 16px);
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
}
:host([data-agy-compact-viewport="true"]) .agy-sb-modal-close,
:host([data-agy-compact-viewport="true"]) .agy-sb-modal-tab,
:host([data-agy-short-viewport="true"]) .agy-sb-modal-close,
:host([data-agy-short-viewport="true"]) .agy-sb-modal-tab,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-close,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-tab,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-close,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-tab {
  min-height: 32px;
  height: auto;
}
:host([data-agy-compact-viewport="true"]) .agy-sb-modal-btn,
:host([data-agy-short-viewport="true"]) .agy-sb-modal-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-modal-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-modal-btn {
  min-height: 36px;
  height: auto;
}
`;

const DRAFT_TARGET_SHADOW_CSS = `
${THEME_TOKENS_CSS}

:host {
  display: block;
  width: 100%;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
  color: var(--agy-sb-text-primary);
}

.agy-sb-draft-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border-radius: 10px;
  border: 1px solid var(--agy-sb-border-card);
  background: var(--agy-sb-bg-subcard);
  font-size: 12px;
  line-height: 1.35;
  color: var(--agy-sb-text-secondary);
  box-sizing: border-box;
}

.agy-sb-draft-bar[data-bound-override="true"] {
  border-color: var(--agy-sb-border-subcard);
}

.agy-sb-draft-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.agy-sb-draft-prefix {
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-sb-text-muted);
  white-space: nowrap;
}

.agy-sb-draft-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
  min-width: 0;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--agy-sb-bg-subtle-pill);
  border: 1px solid var(--agy-sb-border-card);
  color: var(--agy-sb-text-primary);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}

.agy-sb-draft-chip[data-chip="worktree"],
.agy-sb-draft-chip[data-chip="branch"] {
  color: var(--agy-sb-text-secondary);
  font-weight: 400;
}

.agy-sb-draft-chip-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.78;
}

.agy-sb-draft-chip-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-sb-draft-dismiss {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--agy-sb-text-muted);
  cursor: pointer;
  padding: 0;
  transition: background-color 120ms ease, color 120ms ease;
}

.agy-sb-draft-dismiss:hover {
  background: var(--agy-sb-bg-control-hover);
  color: var(--agy-sb-text-primary);
}

.agy-sb-draft-dismiss:focus-visible {
  outline: 2px solid var(--agy-sb-focus-ring);
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .agy-sb-draft-dismiss {
    transition: none;
  }
}
`;

const MENU_SHADOW_CSS = `
${THEME_TOKENS_CSS}
:host {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: var(--agy-sb-font-size, 13px);
  line-height: 1.45;
  color: var(--foreground, var(--ag-text-primary, var(--agy-sb-text-primary)));
  -webkit-app-region: no-drag;
  box-sizing: border-box;
}

* {
  box-sizing: border-box;
}

${MENU_CORE_CSS}

@media (max-width: 1120px), (max-height: 700px) {
  .agy-sb-menu-item {
    min-height: 32px;
  }
}

:host([data-agy-compact-viewport="true"]) .agy-sb-menu-item,
:host([data-agy-short-viewport="true"]) .agy-sb-menu-item,
:host-context(html[data-agy-compact-viewport="true"]) .agy-sb-menu-item,
:host-context(html[data-agy-short-viewport="true"]) .agy-sb-menu-item {
  min-height: 32px;
}
`;

module.exports = {
  HOST_TOGGLE_CSS,
  SHADOW_CSS,
  NATIVE_TOGGLE_SHADOW_CSS,
  MODAL_SHADOW_CSS,
  DRAFT_TARGET_SHADOW_CSS,
  MENU_SHADOW_CSS
};
