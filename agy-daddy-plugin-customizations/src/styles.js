'use strict';

/**
 * Light DOM CSS injected into document to support zero-invasion in-place replacement
 * of Antigravity's native /customizations view without destroying React DOM nodes,
 * plus the standalone full-page overlay host container.
 */
const HOST_TOGGLE_CSS = `
[data-agy-custom-host="1"] {
  position: relative !important;
}
[data-agy-custom-mode="enhanced"] {
  display: flex !important;
  flex-direction: column !important;
  min-height: 0 !important;
}
[data-agy-custom-mode="enhanced"] > *:not(#agy-customizations-enhanced-root):not(#agy-customizations-native-toggle-root) {
  display: none !important;
}
#agy-customizations-enhanced-root {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 0%;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}
#agy-customizations-enhanced-root[hidden] {
  display: none !important;
}
#agy-customizations-native-toggle-root {
  position: absolute;
  top: 14px;
  right: 18px;
  z-index: 40;
  display: inline-flex;
  align-items: center;
  width: auto;
  height: auto;
  overflow: visible;
  box-sizing: border-box;
  pointer-events: auto;
}
#agy-customizations-native-toggle-root[data-anchored="true"] {
  right: auto;
  transform: translateY(-50%);
}
#agy-customizations-native-toggle-root[hidden] {
  display: none !important;
}
[data-agy-custom-host="1"][data-agy-custom-mode="native"] [data-agy-custom-toggle-spacer="1"] {
  margin-right: var(--agy-custom-toggle-reserve, 46px) !important;
  max-width: calc(100% - var(--agy-custom-toggle-reserve, 46px)) !important;
}
#agy-customizations-page-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483640;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}
#agy-customizations-page-overlay[hidden] {
  display: none !important;
}
`;

/**
 * Styles injected into host Shadow DOM for the compact topbar popover.
 * Reuses native Antigravity CSS custom properties inherited across Shadow DOM.
 */
const POPOVER_CSS = `
.agy-cc-pop {
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 292px;
  max-width: 344px;
  font-family: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif);
}
.agy-cc-pop-header-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
}
.agy-cc-pop-ws {
  font-size: 11px;
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1 1 auto;
}
.agy-cc-pop-active-pill {
  font-size: 11px;
  font-weight: var(--font-weight-medium, 500);
  font-variant-numeric: tabular-nums;
  color: var(--secondary-foreground, var(--ag-text-secondary, #a1a1aa));
  background: var(--muted, var(--ag-bg-subcard, rgba(113, 113, 122, 0.08)));
  border: 1px solid var(--border, var(--ag-border-card, rgba(161, 161, 170, 0.14)));
  padding: 1px 7px;
  border-radius: var(--nux-radius-pill, 9999px);
  white-space: nowrap;
}
.agy-cc-pop-error-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 9px;
  background: rgba(239, 68, 68, 0.10);
  border: 1px solid rgba(239, 68, 68, 0.28);
  color: var(--error, #ef4444);
  font-size: 11.5px;
}
.agy-cc-pop-error-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1 1 auto;
}
.agy-cc-pop-retry-btn {
  appearance: none;
  border: 1px solid rgba(239, 68, 68, 0.35);
  background: transparent;
  color: var(--error, #ef4444);
  font-family: inherit;
  font-size: 11px;
  font-weight: var(--font-weight-medium, 500);
  padding: 2px 8px;
  border-radius: var(--nux-radius-pill, 9999px);
  cursor: pointer;
  white-space: nowrap;
}
.agy-cc-pop-retry-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.agy-cc-pop-state {
  padding: 14px 12px;
  border-radius: var(--nux-radius-md, 12px);
  background: var(--muted, var(--ag-bg-subcard, rgba(113, 113, 122, 0.06)));
  border: 1px solid var(--border, var(--ag-border-card, rgba(161, 161, 170, 0.14)));
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
  font-size: 12px;
  text-align: center;
}
.agy-cc-pop-summary {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 12px;
  border-radius: var(--nux-radius-md, 12px);
  background: var(--muted, var(--ag-bg-subcard, rgba(113, 113, 122, 0.06)));
  border: 1px solid var(--border, var(--ag-border-card, rgba(161, 161, 170, 0.14)));
}
.agy-cc-pop-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--secondary-foreground, var(--ag-text-secondary, #a1a1aa));
}
.agy-cc-pop-val {
  font-weight: var(--font-weight-semibold, 600);
  font-variant-numeric: tabular-nums;
  color: var(--foreground, var(--ag-text-primary, #e4e4e7));
}
.agy-cc-pop-track {
  height: 5px;
  border-radius: var(--nux-radius-pill, 9999px);
  background: var(--secondary, rgba(161, 161, 170, 0.16));
  overflow: hidden;
}
.agy-cc-pop-rules-budget {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 2px;
}
.agy-cc-pop-sub-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
}
.agy-cc-pop-sub-val {
  font-variant-numeric: tabular-nums;
  color: var(--secondary-foreground, var(--ag-text-secondary, #a1a1aa));
}
.agy-cc-pop-sub-track {
  height: 3px;
  border-radius: var(--nux-radius-pill, 9999px);
  background: var(--secondary, rgba(161, 161, 170, 0.16));
  overflow: hidden;
}
.agy-cc-pop-fill {
  height: 100%;
  border-radius: var(--nux-radius-pill, 9999px);
  background: var(--primary, var(--foreground, #71717a));
  transition: width 180ms var(--ease-cubic-out, cubic-bezier(0.23, 1, 0.32, 1));
}
.agy-cc-pop-fill[data-tone="warn"] {
  background: var(--warning, #d97706);
}
.agy-cc-pop-fill[data-tone="danger"] {
  background: var(--error, #ef4444);
}
.agy-cc-pop-mini-grid,
.agy-cc-pop-mcp-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.agy-cc-pop-mini-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--card, var(--ag-bg-card, rgba(113, 113, 122, 0.05)));
  border: 1px solid var(--border, transparent);
  min-width: 0;
}
.agy-cc-pop-mini-cell[data-tone="danger"] {
  border-color: rgba(239, 68, 68, 0.28);
}
.agy-cc-pop-mini-cell[data-tone="danger"] .agy-cc-pop-mini-value,
.agy-cc-pop-mini-cell[data-tone="danger"] .agy-cc-pop-mini-sub {
  color: var(--error, #ef4444);
}
.agy-cc-pop-mini-label {
  font-size: 11px;
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-cc-pop-mini-value {
  font-size: 13px;
  font-weight: var(--font-weight-semibold, 600);
  font-variant-numeric: tabular-nums;
  color: var(--foreground, var(--ag-text-primary, #e4e4e7));
}
.agy-cc-pop-mini-sub {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
}
.agy-cc-pop-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.agy-cc-pop-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.agy-cc-pop-sec-title {
  font-size: 11px;
  font-weight: var(--font-weight-medium, 500);
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
  padding: 0 2px;
}
.agy-cc-pop-sec-meta {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--secondary-foreground, var(--ag-text-secondary, #a1a1aa));
  padding-right: 2px;
}
.agy-cc-pop-inline-empty {
  padding: 9px 10px;
  border-radius: 9px;
  background: var(--muted, var(--ag-bg-subcard, rgba(113, 113, 122, 0.05)));
  border: 1px solid var(--border, var(--ag-border-card, rgba(161, 161, 170, 0.12)));
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
  font-size: 11.5px;
  text-align: center;
}
.agy-cc-pop-kind-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.agy-cc-pop-kind-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--muted, var(--ag-bg-subcard, rgba(113, 113, 122, 0.06)));
  border: 1px solid var(--border, var(--ag-border-card, rgba(161, 161, 170, 0.12)));
  min-width: 0;
}
.agy-cc-pop-kind-cell[data-empty="true"] {
  opacity: 0.55;
}
.agy-cc-pop-kind-label {
  font-size: 11px;
  color: var(--secondary-foreground, var(--ag-text-secondary, #a1a1aa));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-cc-pop-kind-value {
  font-size: 11.5px;
  font-weight: var(--font-weight-semibold, 600);
  font-variant-numeric: tabular-nums;
  color: var(--foreground, var(--ag-text-primary, #e4e4e7));
  white-space: nowrap;
}
.agy-cc-pop-top-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.agy-cc-pop-top-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px 9px;
  border-radius: 9px;
  background: var(--muted, var(--ag-bg-subcard, rgba(113, 113, 122, 0.06)));
  border: 1px solid var(--border, var(--ag-border-card, rgba(161, 161, 170, 0.12)));
}
.agy-cc-pop-top-item[data-tone="danger"] {
  border-color: rgba(239, 68, 68, 0.28);
}
.agy-cc-pop-top-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.agy-cc-pop-top-left {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1 1 auto;
}
.agy-cc-pop-top-name {
  font-size: 12px;
  font-weight: var(--font-weight-medium, 500);
  color: var(--foreground, var(--ag-text-primary, #e4e4e7));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-cc-pop-top-tag {
  font-size: 10px;
  color: var(--muted-foreground, var(--ag-text-muted, #71717a));
  background: var(--card, var(--ag-bg-card, rgba(113, 113, 122, 0.08)));
  border: 1px solid var(--border, transparent);
  padding: 0 5px;
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
}
.agy-cc-pop-top-tok {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--secondary-foreground, var(--ag-text-secondary, #a1a1aa));
  white-space: nowrap;
  flex-shrink: 0;
}
.agy-cc-pop-top-item[data-tone="danger"] .agy-cc-pop-top-tok {
  color: var(--error, #ef4444);
}
.agy-cc-pop-open-btn {
  width: 100%;
  justify-content: center;
  border-radius: var(--nux-radius-pill, 9999px);
}
@media (max-width: 600px) {
  .agy-cc-pop {
    min-width: 0;
    width: 100%;
    max-width: 100%;
  }
  .agy-cc-pop-mini-grid,
  .agy-cc-pop-mcp-grid,
  .agy-cc-pop-kind-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .agy-cc-pop-open-btn {
    min-height: 36px;
  }
}
@media (max-width: 360px) {
  .agy-cc-pop-mini-grid,
  .agy-cc-pop-mcp-grid,
  .agy-cc-pop-kind-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
:host([data-agy-compact-viewport="true"]) .agy-cc-pop,
:host-context(html[data-agy-compact-viewport="true"]) .agy-cc-pop {
  min-width: 0;
  width: 100%;
  max-width: 100%;
}
:host([data-agy-compact-viewport="true"]) .agy-cc-pop-mini-grid,
:host([data-agy-compact-viewport="true"]) .agy-cc-pop-mcp-grid,
:host([data-agy-compact-viewport="true"]) .agy-cc-pop-kind-grid,
:host-context(html[data-agy-compact-viewport="true"]) .agy-cc-pop-mini-grid,
:host-context(html[data-agy-compact-viewport="true"]) .agy-cc-pop-mcp-grid,
:host-context(html[data-agy-compact-viewport="true"]) .agy-cc-pop-kind-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
:host([data-agy-compact-viewport="true"]) .agy-cc-pop-open-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-cc-pop-open-btn {
  min-height: 36px;
}
`;

/**
 * Shadow DOM stylesheet aligned with native Antigravity 2.36 design tokens:
 * inherits --background, --foreground, --card, --card-border, --muted, --secondary,
 * --sidebar-secondary, --secondary-foreground, --muted-foreground, --placeholder,
 * --border, --primary, --primary-foreground, --warning, --error, --font-sans,
 * --font-weight-*, --nux-radius-*, --nux-focus-ring, --ease-cubic-out, --ease-expo-out.
 */
const SHADOW_CSS = `
:host {
  --cc-bg: var(--background, #101010);
  --cc-card: var(--card, #191919);
  --cc-muted: var(--muted, #151515);
  --cc-secondary: var(--secondary, #272727);
  --cc-secondary-hover: var(--sidebar-secondary, #2f2f2f);
  --cc-border: var(--border, rgba(255, 255, 255, 0.08));
  --cc-card-border: var(--card-border, rgba(255, 255, 255, 0.10));
  --cc-border-hover: rgba(255, 255, 255, 0.18);
  --cc-text: var(--foreground, #cccccc);
  --cc-text-secondary: var(--secondary-foreground, #a1a1aa);
  --cc-text-muted: var(--muted-foreground, #8e8e93);
  --cc-placeholder: var(--placeholder, #71717a);
  --cc-primary: var(--primary, #007acc);
  --cc-primary-fg: var(--primary-foreground, #ffffff);
  --cc-seg-active-bg: rgba(255, 255, 255, 0.12);
  --cc-seg-active-shadow: none;
  --cc-switch-track: rgba(255, 255, 255, 0.20);
  --cc-switch-thumb: #ffffff;
  --cc-card-hover-shadow: 0 4px 16px -4px rgba(0, 0, 0, 0.36);
  --cc-dialog-shadow: 0 24px 64px rgba(0, 0, 0, 0.52);
  --cc-warn: var(--warning, #e8975f);
  --cc-warn-bg: rgba(232, 151, 95, 0.12);
  --cc-warn-border: rgba(232, 151, 95, 0.30);
  --cc-danger: var(--error, #de5555);
  --cc-danger-bg: rgba(222, 85, 85, 0.12);
  --cc-danger-border: rgba(222, 85, 85, 0.30);
  --cc-radius-card: var(--nux-radius-md, 12px);
  --cc-radius-dialog: var(--nux-radius-lg, 16px);
  --cc-radius-pill: var(--nux-radius-pill, 9999px);
  --cc-focus-ring: var(--nux-focus-ring, rgba(0, 122, 204, 0.45));
  --cc-ease: var(--ease-cubic-out, cubic-bezier(0.23, 1, 0.32, 1));
  --cc-ease-expo: var(--ease-expo-out, cubic-bezier(0.16, 1, 0.3, 1));

  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  font-family: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif);
  font-size: 13px;
  font-weight: var(--font-weight-normal, 400);
  line-height: 1.5;
  color: var(--cc-text);
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
}

:host([data-agy-theme="light"]) {
  --cc-bg: var(--background, #ffffff);
  --cc-card: var(--card, #ffffff);
  --cc-muted: var(--muted, rgba(10, 10, 12, 0.038));
  --cc-secondary: var(--secondary, rgba(10, 10, 12, 0.06));
  --cc-secondary-hover: var(--sidebar-secondary, rgba(10, 10, 12, 0.085));
  --cc-border: var(--border, rgba(10, 10, 12, 0.06));
  --cc-card-border: var(--card-border, rgba(10, 10, 12, 0.075));
  --cc-border-hover: rgba(10, 10, 12, 0.16);
  --cc-text: var(--foreground, #0a0a0c);
  --cc-text-secondary: var(--secondary-foreground, #3f3f46);
  --cc-text-muted: var(--muted-foreground, #52525b);
  --cc-placeholder: var(--placeholder, #6e6e77);
  --cc-primary: var(--primary, #2f75c3);
  --cc-primary-fg: var(--primary-foreground, #ffffff);
  --cc-seg-active-bg: var(--background, #ffffff);
  --cc-seg-active-shadow: 0 1px 2px rgba(10, 10, 12, 0.08), 0 0 0 0.5px rgba(10, 10, 12, 0.05);
  --cc-switch-track: rgba(10, 10, 12, 0.16);
  --cc-switch-thumb: #ffffff;
  --cc-card-hover-shadow: 0 4px 12px -4px rgba(16, 24, 40, 0.08), 0 1px 2px rgba(16, 24, 40, 0.04);
  --cc-dialog-shadow: 0 20px 56px rgba(10, 10, 12, 0.18), 0 2px 8px rgba(10, 10, 12, 0.06);
  --cc-warn: var(--warning, #946800);
  --cc-warn-bg: rgba(148, 104, 0, 0.08);
  --cc-warn-border: rgba(148, 104, 0, 0.24);
  --cc-danger: var(--error, #dc2626);
  --cc-danger-bg: rgba(220, 38, 38, 0.08);
  --cc-danger-border: rgba(220, 38, 38, 0.24);
}

* {
  box-sizing: border-box;
}

button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
a:focus-visible {
  outline: 2px solid var(--cc-focus-ring);
  outline-offset: 2px;
}

.cc-overlay-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--scrim, rgba(10, 10, 12, 0.28));
  backdrop-filter: blur(4px);
  overscroll-behavior: contain;
}

.cc-overlay-dialog {
  display: flex;
  flex-direction: column;
  width: min(1140px, calc(100vw - 40px));
  height: min(840px, calc(100vh - 40px));
  max-width: 100%;
  max-height: 100%;
  border-radius: var(--cc-radius-dialog);
  background: var(--cc-bg);
  border: 1px solid var(--cc-card-border);
  box-shadow: var(--cc-dialog-shadow);
  overflow: hidden;
  overscroll-behavior: contain;
  animation: cc-dialog-in 180ms var(--cc-ease-expo);
}

@keyframes cc-dialog-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.cc-page-shell {
  position: relative;
  z-index: 25;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--cc-bg);
  color: var(--cc-text);
  overflow: hidden;
}

.cc-page-header {
  width: 100%;
  padding: var(--cc-align-pad-top, 28px) var(--cc-align-pad-right, 32px) 12px var(--cc-align-pad-left, 32px);
  background: var(--cc-bg);
  flex-shrink: 0;
}

.cc-header-inner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  max-width: var(--cc-align-max-width, 896px);
  margin: 0 auto;
  width: 100%;
}

.cc-header-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 280px;
}

.cc-title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cc-page-title {
  margin: 0;
  font-size: 18px;
  font-weight: var(--font-weight-semibold, 600);
  letter-spacing: -0.015em;
  line-height: 1.35;
  color: var(--cc-text);
}

.cc-page-subtitle {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--cc-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cc-header-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-height: var(--cc-align-title-h, 28px);
  transform: translateY(var(--cc-align-right-offset-y, 0px));
  flex-shrink: 0;
}

.cc-page-scroll {
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 12px calc(max(0px, var(--cc-align-pad-right, 32px) - var(--cc-scrollbar-gutter, 0px))) 36px var(--cc-align-pad-left, 32px);
}

.cc-page-inner {
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: var(--cc-align-max-width, 896px);
  margin: 0 auto;
  width: 100%;
}

@media (max-width: 720px) {
  .cc-page-shell:not([data-layout-aligned="native"]) .cc-page-header {
    padding: 16px 18px 10px;
  }
  .cc-page-shell:not([data-layout-aligned="native"]) .cc-page-scroll {
    padding: 12px 18px 28px;
  }
}

.cc-toast {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  border-radius: var(--cc-radius-card);
  font-size: 12.5px;
  border: 1px solid var(--cc-border);
  background: var(--cc-muted);
  color: var(--cc-text);
}
.cc-toast[data-tone="warn"] {
  background: var(--cc-warn-bg);
  border-color: var(--cc-warn-border);
  color: var(--cc-warn);
}
.cc-toast[data-tone="error"] {
  background: var(--cc-danger-bg);
  border-color: var(--cc-danger-border);
  color: var(--cc-danger);
}

.cc-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.cc-section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.cc-section-title {
  font-size: 13.5px;
  font-weight: var(--font-weight-semibold, 600);
  color: var(--cc-text);
}

.cc-section-desc {
  font-size: 12px;
  line-height: 1.45;
  color: var(--cc-text-muted);
}

.cc-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 18px;
  border-radius: var(--cc-radius-card);
  background: var(--cc-card);
  border: 1px solid var(--cc-card-border);
}

.cc-budget-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.cc-budget-figure {
  font-size: 13.5px;
  font-weight: var(--font-weight-semibold, 600);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--cc-text);
}
.cc-budget-figure[data-tone="warn"] { color: var(--cc-warn); }
.cc-budget-figure[data-tone="danger"] { color: var(--cc-danger); }

.cc-progress-track {
  width: 100%;
  height: 5px;
  border-radius: var(--cc-radius-pill);
  background: var(--cc-secondary);
  overflow: hidden;
}

.cc-progress-fill {
  height: 100%;
  border-radius: var(--cc-radius-pill);
  background: var(--cc-primary);
  transition: width 220ms var(--cc-ease);
}
.cc-progress-fill[data-nonzero="true"] {
  min-width: 4px;
}
.cc-progress-fill[data-tone="warn"] { background: var(--cc-warn); }
.cc-progress-fill[data-tone="danger"] { background: var(--cc-danger); }

.cc-kpi-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 680px) {
  .cc-kpi-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.cc-kpi-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
}
.cc-kpi-label {
  font-size: 11.5px;
  color: var(--cc-text-muted);
}
.cc-kpi-value {
  font-size: 14px;
  font-weight: var(--font-weight-semibold, 600);
  font-variant-numeric: tabular-nums;
  color: var(--cc-text);
}

.cc-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--cc-border);
}
.cc-alert-warn {
  background: var(--cc-warn-bg);
  border-color: var(--cc-warn-border);
}
.cc-alert-danger {
  background: var(--cc-danger-bg);
  border-color: var(--cc-danger-border);
}
.cc-alert-main {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  flex: 1 1 260px;
}
.cc-alert-main > .cc-form-col {
  min-width: 0;
  flex: 1 1 auto;
}
.cc-alert-desc-scroll {
  display: block;
  max-height: calc(1.45em * 5);
  overflow-y: auto;
  scrollbar-width: thin;
  word-break: break-word;
  padding-right: 4px;
}
.cc-alert-icon {
  margin-top: 2px;
  color: var(--cc-warn);
  flex-shrink: 0;
}
.cc-alert-danger .cc-alert-icon {
  color: var(--cc-danger);
}

.cc-toolbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 12px;
}

.cc-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 220px;
  flex: 1 1 260px;
  max-width: 340px;
}
.cc-search-icon {
  position: absolute;
  left: 11px;
  color: var(--cc-placeholder);
  pointer-events: none;
  display: inline-flex;
}
.cc-input {
  width: 100%;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid var(--cc-card-border);
  background: var(--cc-muted);
  color: var(--cc-text);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
  transition: border-color 150ms var(--cc-ease), background-color 150ms var(--cc-ease);
}
.cc-input::placeholder {
  color: var(--cc-placeholder);
}
.cc-input:hover {
  border-color: var(--cc-border-hover);
}
.cc-input:focus {
  background: var(--cc-card);
  border-color: var(--cc-primary);
}
.cc-search-input {
  padding-left: 32px;
  border-radius: var(--cc-radius-pill);
}

.cc-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: var(--cc-radius-pill);
  background: var(--cc-secondary);
  border: none;
}

.cc-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: var(--cc-radius-pill);
  background: transparent;
  color: var(--cc-text-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: var(--font-weight-medium, 500);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms var(--cc-ease), color 150ms var(--cc-ease), box-shadow 150ms var(--cc-ease);
}
.cc-seg-btn:hover:not(:disabled) {
  color: var(--cc-text);
}
.cc-seg-btn.active,
.cc-seg-btn[data-active="true"] {
  background: var(--cc-seg-active-bg);
  color: var(--cc-text);
  font-weight: var(--font-weight-semibold, 600);
  box-shadow: var(--cc-seg-active-shadow);
}
.cc-seg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cc-type-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.cc-filter-chip {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border-radius: var(--cc-radius-pill);
  border: 1px solid var(--cc-border);
  background: transparent;
  color: var(--cc-text-secondary);
  font-family: inherit;
  font-size: 12px;
  font-weight: var(--font-weight-medium, 500);
  cursor: pointer;
  transition: background-color 140ms var(--cc-ease), border-color 140ms var(--cc-ease), color 140ms var(--cc-ease);
}
.cc-filter-chip:hover {
  background: var(--cc-muted);
  border-color: var(--cc-card-border);
  color: var(--cc-text);
}
.cc-filter-chip[data-active="true"] {
  background: var(--cc-secondary);
  border-color: var(--cc-card-border);
  color: var(--cc-text);
  font-weight: var(--font-weight-semibold, 600);
}

.cc-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--cc-radius-pill);
  font-size: 11px;
  font-weight: var(--font-weight-medium, 500);
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
  color: var(--cc-text-secondary);
  white-space: nowrap;
}
.cc-chip[data-tone="accent"] {
  background: var(--cc-secondary);
  border-color: transparent;
  color: var(--cc-text);
}
.cc-chip[data-tone="warn"] {
  background: var(--cc-warn-bg);
  border-color: var(--cc-warn-border);
  color: var(--cc-warn);
}
.cc-chip[data-tone="danger"] {
  background: var(--cc-danger-bg);
  border-color: var(--cc-danger-border);
  color: var(--cc-danger);
}
.cc-chip-repo {
  max-width: 210px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
}
.cc-chip-repo-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.cc-skills-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.cc-skills-sort-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.cc-skills-sort-label {
  font-size: 12px;
  font-weight: var(--font-weight-medium, 500);
  color: var(--cc-text-muted);
  white-space: nowrap;
}
.cc-skills-view-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.cc-skills-group-toggle {
  gap: 6px;
}
.cc-skills-group-toggle[data-active="true"] {
  background: var(--cc-primary);
  border-color: transparent;
  color: var(--cc-primary-fg);
}

.cc-repo-groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.cc-repo-group {
  display: flex;
  flex-direction: column;
  border-radius: var(--cc-radius-card);
  border: 1px solid var(--cc-border);
  background: var(--cc-muted);
  overflow: hidden;
  min-width: 0;
}
.cc-repo-group-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  min-width: 0;
}
.cc-repo-group-toggle {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 4px 6px;
  margin: -4px -6px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--cc-text);
  font-family: inherit;
  cursor: pointer;
  text-align: left;
  transition: background-color 140ms var(--cc-ease);
}
.cc-repo-group-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  min-width: 0;
}
.cc-repo-group-desc {
  padding-left: 20px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--cc-text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.cc-repo-group-toggle:hover {
  background: var(--cc-secondary);
}
.cc-repo-group-toggle:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--cc-focus-ring);
}
.cc-repo-chevron {
  flex-shrink: 0;
  color: var(--cc-text-muted);
  transition: transform 140ms var(--cc-ease);
}
.cc-repo-group[data-collapsed="true"] .cc-repo-chevron {
  transform: rotate(-90deg);
}
.cc-repo-icon {
  flex-shrink: 0;
  color: var(--cc-text-secondary);
}
.cc-repo-group-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  font-weight: var(--font-weight-semibold, 600);
  color: var(--cc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.cc-repo-group-name-unassigned {
  font-family: inherit;
  color: var(--cc-text-secondary);
}
.cc-repo-group-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex-shrink: 0;
}
.cc-repo-group-select {
  flex-shrink: 0;
}
.cc-repo-group-body {
  padding: 4px 12px 12px;
}

.cc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 13px;
  border-radius: var(--cc-radius-pill);
  border: 1px solid transparent;
  background: var(--cc-secondary);
  color: var(--cc-text);
  font-family: inherit;
  font-size: 12px;
  font-weight: var(--font-weight-medium, 500);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms var(--cc-ease), border-color 140ms var(--cc-ease), opacity 140ms var(--cc-ease);
}
.cc-btn:hover:not(:disabled) {
  background: var(--cc-secondary-hover);
}
.cc-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.cc-btn-tooltip-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.cc-btn-tooltip-wrap[data-disabled="true"] {
  cursor: not-allowed;
}
.cc-btn-tooltip-wrap[data-disabled="true"] > .cc-btn:disabled {
  pointer-events: none;
}
.cc-btn-tooltip {
  position: absolute;
  bottom: calc(100% + 7px);
  left: 0;
  transform: translateY(2px);
  padding: 5px 9px;
  border-radius: 6px;
  background: var(--cc-card);
  color: var(--cc-text);
  border: 1px solid var(--cc-card-border);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.32);
  font-size: 11.5px;
  font-weight: var(--font-weight-medium, 500);
  line-height: 1.35;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 120ms var(--cc-ease), transform 120ms var(--cc-ease), visibility 120ms var(--cc-ease);
  z-index: 60;
}
.cc-btn-tooltip-wrap:hover .cc-btn-tooltip,
.cc-btn-tooltip-wrap:focus-within .cc-btn-tooltip {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}
.cc-btn-primary {
  background: var(--cc-primary);
  border-color: transparent;
  color: var(--cc-primary-fg);
}
.cc-btn-primary:hover:not(:disabled) {
  background: var(--cc-primary);
  opacity: 0.9;
}
.cc-btn-danger {
  background: var(--cc-danger-bg);
  border-color: var(--cc-danger-border);
  color: var(--cc-danger);
}
.cc-btn-danger:hover:not(:disabled) {
  background: var(--cc-danger-bg);
  opacity: 0.9;
}
.cc-btn-compact {
  height: 26px;
  padding: 0 10px;
  font-size: 11.5px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
  color: var(--cc-text-secondary);
}
.cc-btn-compact:hover:not(:disabled) {
  background: var(--cc-secondary);
  border-color: var(--cc-card-border);
  color: var(--cc-text);
}
.cc-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: var(--cc-radius-pill);
  border: 1px solid transparent;
  background: transparent;
  color: var(--cc-text-secondary);
  cursor: pointer;
  transition: background-color 140ms var(--cc-ease), color 140ms var(--cc-ease);
}
.cc-icon-btn:hover {
  background: var(--cc-secondary);
  color: var(--cc-text);
}

.cc-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(310px, 100%), 1fr));
  gap: 12px;
}

.cc-asset-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 16px;
  border-radius: var(--cc-radius-card);
  background: var(--cc-card);
  border: 1px solid var(--cc-card-border);
  min-width: 0;
  transition: border-color 150ms var(--cc-ease), box-shadow 150ms var(--cc-ease);
}
.cc-asset-card:hover {
  border-color: var(--cc-border-hover);
  box-shadow: var(--cc-card-hover-shadow);
}
.cc-asset-card[data-enabled="false"] {
  opacity: 0.65;
}
.cc-asset-card[data-excluded="true"] {
  border-color: var(--cc-danger-border);
}

.cc-card-head {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.cc-card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.cc-card-title-group {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  min-width: 0;
  flex: 1 1 0%;
  overflow: hidden;
}
.cc-card-title {
  font-size: 13.5px;
  line-height: 1.35;
  font-weight: var(--font-weight-semibold, 600);
  color: var(--cc-text);
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cc-card-ver {
  font-size: 11px;
  line-height: 1.35;
  color: var(--cc-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.cc-card-ver:empty {
  display: none;
}
.cc-card-badges {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  flex-shrink: 0;
  max-width: 52%;
}
.cc-card-desc {
  font-size: 12px;
  line-height: 1.48;
  color: var(--cc-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.cc-card-path {
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--cc-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cc-plugin-origin-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--cc-border);
  background: var(--cc-muted);
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--cc-text-secondary);
}
.cc-plugin-origin-text {
  min-width: 0;
  flex: 1 1 auto;
}

.cc-token-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--cc-muted);
}
.cc-token-box .cc-progress-track {
  height: 4px;
}
.cc-bar-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--cc-text-muted);
}
.cc-token-val {
  font-weight: var(--font-weight-medium, 500);
  font-variant-numeric: tabular-nums;
  color: var(--cc-text-secondary);
}

.cc-mcp-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 11px;
  border-radius: 10px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
}
.cc-mcp-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.cc-mcp-title {
  font-size: 12px;
  font-weight: var(--font-weight-semibold, 600);
  color: var(--cc-text);
}
.cc-mcp-hint {
  font-size: 11px;
  color: var(--cc-text-muted);
}
.cc-mcp-box .cc-seg-btn {
  height: 22px;
  padding: 0 9px;
  font-size: 11px;
}
.cc-mcp-expand-btn {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--cc-text-secondary);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.cc-mcp-expand-btn:hover {
  color: var(--cc-text);
}
.cc-mcp-tools-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 76px;
  overflow: hidden;
  align-content: flex-start;
}
.cc-mcp-tool-chip {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10.5px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cc-details-scroll-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 400px;
  overflow-y: auto;
  scrollbar-width: thin;
  padding-right: 2px;
}
.cc-details-tool-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
  font-size: 12px;
}
.cc-details-tool-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--cc-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1 1 auto;
}
.cc-details-tool-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.cc-card-foot {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--cc-border);
}
.cc-foot-actions,
.cc-foot-right {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cc-foot-right {
  min-height: 26px;
  flex-shrink: 0;
}

/* Native Antigravity-aligned pill toggle switch (replaces raw browser checkbox) */
.cc-toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}
.cc-toggle input[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  width: 32px;
  height: 18px;
  margin: 0;
  border: none;
  border-radius: var(--cc-radius-pill);
  background: var(--cc-switch-track);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 160ms var(--cc-ease);
}
.cc-toggle input[type="checkbox"]::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--cc-switch-thumb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
  transition: transform 160ms var(--cc-ease);
}
.cc-toggle input[type="checkbox"]:checked {
  background: var(--cc-primary);
}
.cc-toggle input[type="checkbox"]:checked::after {
  transform: translateX(14px);
}
.cc-toggle input[type="checkbox"]:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cc-empty-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 28px 18px;
  text-align: center;
}
.cc-empty-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

.cc-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--scrim, rgba(10, 10, 12, 0.28));
  backdrop-filter: blur(4px);
  overscroll-behavior: contain;
}
.cc-modal-dialog {
  display: flex;
  flex-direction: column;
  width: min(620px, 100%);
  max-height: min(100%, calc(100vh - 48px));
  border-radius: var(--cc-radius-dialog);
  background: var(--cc-bg);
  border: 1px solid var(--cc-card-border);
  box-shadow: var(--cc-dialog-shadow);
  overflow: hidden;
  overscroll-behavior: contain;
  animation: cc-dialog-in 180ms var(--cc-ease-expo);
}
.cc-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--cc-border);
  flex-shrink: 0;
}
.cc-modal-title {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-semibold, 600);
  color: var(--cc-text);
}
.cc-modal-desc {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--cc-text-muted);
}
.cc-modal-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  gap: 12px;
  padding: 16px 20px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.cc-modal-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.cc-form-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.cc-form-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cc-field-label {
  font-size: 12.5px;
  font-weight: var(--font-weight-medium, 500);
  color: var(--cc-text);
}
.cc-market-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
}
.cc-market-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
}
.cc-modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 20px;
  border-top: 1px solid var(--cc-border);
  flex-shrink: 0;
}
.cc-modal-footer > .cc-section-desc {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cc-modal-footer > .cc-foot-actions {
  flex-shrink: 0;
}

.cc-native-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 13px;
  border-radius: var(--cc-radius-pill);
  border: 1px solid var(--cc-card-border);
  background: var(--cc-card);
  color: var(--cc-text);
  font-family: inherit;
  font-size: 12px;
  font-weight: var(--font-weight-medium, 500);
  cursor: pointer;
  box-shadow: var(--nux-chip-shadow, 0 4px 12px -4px rgba(16, 24, 40, 0.16), 0 1px 2px rgba(16, 24, 40, 0.06));
  transition: background-color 140ms var(--cc-ease), border-color 140ms var(--cc-ease), color 140ms var(--cc-ease);
}
.cc-native-pill-btn:hover {
  background: var(--cc-secondary);
  border-color: var(--cc-border-hover);
}

.cc-svg-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  line-height: 1;
}

.cc-spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--cc-card-border);
  border-top-color: var(--cc-primary);
  animation: cc-spin 0.7s linear infinite;
}
@keyframes cc-spin {
  to { transform: rotate(360deg); }
}

/* Header enhanced-view switch aligned with native-view Toggle switch */
.cc-header-switch-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}
.cc-header-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 36px;
  height: 20px;
  padding: 0;
  margin: 0;
  border-radius: var(--cc-radius-pill);
  border: 1px solid var(--cc-card-border);
  background: var(--cc-switch-track);
  cursor: pointer;
  flex-shrink: 0;
  appearance: none;
  -webkit-appearance: none;
  transition: background-color 160ms var(--cc-ease), border-color 160ms var(--cc-ease);
}
.cc-header-switch[aria-checked="true"],
.cc-header-switch[data-checked="true"] {
  background: var(--cc-primary);
  border-color: transparent;
}
.cc-header-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--cc-switch-thumb);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
  pointer-events: none;
  transition: transform 160ms var(--cc-ease);
}
.cc-header-switch[aria-checked="true"] .cc-header-switch-thumb,
.cc-header-switch[data-checked="true"] .cc-header-switch-thumb {
  transform: translateX(16px);
}
.cc-header-switch-tooltip {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  left: auto;
  transform: translateY(-2px);
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--cc-card);
  color: var(--cc-text);
  border: 1px solid var(--cc-card-border);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.32);
  font-size: 11.5px;
  font-weight: var(--font-weight-medium, 500);
  line-height: 1.35;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 120ms var(--cc-ease), transform 120ms var(--cc-ease), visibility 120ms var(--cc-ease);
  z-index: 60;
}
.cc-header-switch-wrap:hover .cc-header-switch-tooltip,
.cc-header-switch:focus-visible + .cc-header-switch-tooltip {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}

/* Workspace context banner shown only under Workspace scope */
.cc-ws-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 9px 14px;
  border-radius: 10px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
  font-size: 12px;
}
.cc-ws-banner-title {
  font-weight: var(--font-weight-semibold, 600);
  color: var(--cc-text);
}
.cc-ws-banner-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  color: var(--cc-text-muted);
  word-break: break-all;
}

/* Status filter + batch selection toolbar */
.cc-subtoolbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.cc-batch-bar {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.cc-batch-count {
  font-size: 12px;
  color: var(--cc-text-secondary);
  margin-right: 2px;
}
.cc-select-box {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--cc-primary);
  cursor: pointer;
  flex-shrink: 0;
}
.cc-asset-card[data-selected="true"] {
  border-color: var(--cc-primary);
}
.cc-inline-error {
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--cc-danger-bg);
  border: 1px solid var(--cc-danger-border);
  color: var(--cc-danger);
  font-size: 11.5px;
  line-height: 1.45;
}

/* Viewer & MCP Editor modals */
.cc-modal-dialog-wide {
  width: min(760px, 100%);
}
.cc-code-viewer {
  margin: 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
  color: var(--cc-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 440px;
  overflow: auto;
}
.cc-file-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.cc-textarea {
  width: 100%;
  min-height: 92px;
  padding: 9px 12px;
  border-radius: 9px;
  border: 1px solid var(--cc-card-border);
  background: var(--cc-muted);
  color: var(--cc-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
  outline: none;
}
.cc-textarea:focus {
  background: var(--cc-card);
  border-color: var(--cc-primary);
}
.cc-textarea-json {
  min-height: 300px;
}
.cc-kv-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cc-kv-row {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) minmax(140px, 1.6fr) auto;
  gap: 6px;
  align-items: center;
}
.cc-tools-editor-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 180px;
  overflow-y: auto;
}
.cc-tool-edit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--cc-muted);
  border: 1px solid var(--cc-border);
  font-size: 12px;
}
.cc-tool-edit-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cc-tool-edit-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
@media (max-width: 560px) {
  .cc-kv-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .cc-kv-row > :first-child {
    grid-column: 1 / -1;
  }
}
.cc-back-to-list-btn {
  display: none;
}
@media (max-width: 600px) {
  .cc-page-shell .cc-page-header,
  .cc-page-shell:not([data-layout-aligned="native"]) .cc-page-header {
    padding: 12px 12px 10px;
  }
  .cc-page-shell .cc-page-scroll,
  .cc-page-shell:not([data-layout-aligned="native"]) .cc-page-scroll {
    padding: 10px 12px calc(16px + var(--ag-safe-bottom, 36px));
  }
  .cc-header-inner {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .cc-header-left {
    flex: 0 0 auto;
  }
  .cc-header-right {
    width: 100%;
    justify-content: flex-start;
    flex-wrap: wrap;
    transform: none;
  }
  .cc-page-subtitle {
    white-space: normal;
  }
  .cc-kpi-row {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .cc-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .cc-search-wrap {
    min-width: 0;
    max-width: 100%;
    width: 100%;
    flex: 1 1 100%;
  }
  .cc-segmented {
    flex-wrap: wrap;
    max-width: 100%;
    border-radius: 12px;
  }
  .cc-seg-btn,
  .cc-filter-chip,
  .cc-btn {
    min-height: 32px;
    height: auto;
    padding: 5px 12px;
  }
  .cc-card-title-row {
    flex-wrap: wrap;
  }
  .cc-card-badges {
    max-width: 100%;
    justify-content: flex-start;
  }
  .cc-repo-group-head {
    flex-wrap: wrap;
  }
  .cc-repo-group-desc {
    padding-left: 0;
  }
  .cc-overlay-backdrop {
    padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
  }
  .cc-overlay-dialog {
    width: calc(100vw - 16px);
    height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
    border-radius: 12px;
  }
  .cc-modal-backdrop {
    padding: 0;
    align-items: stretch;
    justify-content: stretch;
  }
  .cc-modal-dialog,
  .cc-modal-dialog-wide {
    width: 100%;
    max-width: 100%;
    height: 100%;
    max-height: 100%;
    border-radius: 0;
    border: none;
    animation: none;
  }
  .cc-modal-header {
    padding: 10px 12px;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .cc-back-to-list-btn {
    display: inline-flex;
    min-height: 32px;
    height: auto;
    padding: 4px 10px;
    flex-shrink: 0;
  }
  .cc-modal-body {
    padding: 12px;
  }
  .cc-modal-footer {
    padding: 10px 12px calc(10px + var(--ag-safe-bottom, 36px)) 12px;
    flex-wrap: wrap;
    gap: 8px;
  }
  .cc-modal-footer > .cc-foot-actions {
    width: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .cc-modal-footer .cc-btn {
    flex: 1 1 auto;
    min-height: 36px;
  }
  .cc-form-row,
  .cc-market-row,
  .cc-tool-edit-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
}
:host([data-agy-compact-viewport="true"]) .cc-page-shell .cc-page-header,
:host-context(html[data-agy-compact-viewport="true"]) .cc-page-shell .cc-page-header {
  padding: 12px 12px 10px;
}
:host([data-agy-compact-viewport="true"]) .cc-page-shell .cc-page-scroll,
:host-context(html[data-agy-compact-viewport="true"]) .cc-page-shell .cc-page-scroll {
  padding: 10px 12px calc(16px + var(--ag-safe-bottom, 36px));
}
:host([data-agy-compact-viewport="true"]) .cc-header-inner,
:host-context(html[data-agy-compact-viewport="true"]) .cc-header-inner {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
:host([data-agy-compact-viewport="true"]) .cc-header-left,
:host-context(html[data-agy-compact-viewport="true"]) .cc-header-left {
  flex: 0 0 auto;
}
:host([data-agy-compact-viewport="true"]) .cc-header-right,
:host-context(html[data-agy-compact-viewport="true"]) .cc-header-right {
  width: 100%;
  justify-content: flex-start;
  flex-wrap: wrap;
  transform: none;
}
:host([data-agy-compact-viewport="true"]) .cc-page-subtitle,
:host-context(html[data-agy-compact-viewport="true"]) .cc-page-subtitle {
  white-space: normal;
}
:host([data-agy-compact-viewport="true"]) .cc-kpi-row,
:host-context(html[data-agy-compact-viewport="true"]) .cc-kpi-row {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
:host([data-agy-compact-viewport="true"]) .cc-grid,
:host-context(html[data-agy-compact-viewport="true"]) .cc-grid {
  grid-template-columns: minmax(0, 1fr);
}
:host([data-agy-compact-viewport="true"]) .cc-search-wrap,
:host-context(html[data-agy-compact-viewport="true"]) .cc-search-wrap {
  min-width: 0;
  max-width: 100%;
  width: 100%;
  flex: 1 1 100%;
}
:host([data-agy-compact-viewport="true"]) .cc-segmented,
:host-context(html[data-agy-compact-viewport="true"]) .cc-segmented {
  flex-wrap: wrap;
  max-width: 100%;
  border-radius: 12px;
}
:host([data-agy-compact-viewport="true"]) .cc-seg-btn,
:host([data-agy-compact-viewport="true"]) .cc-filter-chip,
:host([data-agy-compact-viewport="true"]) .cc-btn,
:host-context(html[data-agy-compact-viewport="true"]) .cc-seg-btn,
:host-context(html[data-agy-compact-viewport="true"]) .cc-filter-chip,
:host-context(html[data-agy-compact-viewport="true"]) .cc-btn {
  min-height: 32px;
  height: auto;
  padding: 5px 12px;
}
:host([data-agy-compact-viewport="true"]) .cc-card-title-row,
:host-context(html[data-agy-compact-viewport="true"]) .cc-card-title-row {
  flex-wrap: wrap;
}
:host([data-agy-compact-viewport="true"]) .cc-card-badges,
:host-context(html[data-agy-compact-viewport="true"]) .cc-card-badges {
  max-width: 100%;
  justify-content: flex-start;
}
:host([data-agy-compact-viewport="true"]) .cc-overlay-backdrop,
:host-context(html[data-agy-compact-viewport="true"]) .cc-overlay-backdrop {
  padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
}
:host([data-agy-compact-viewport="true"]) .cc-overlay-dialog,
:host-context(html[data-agy-compact-viewport="true"]) .cc-overlay-dialog {
  width: calc(100vw - 16px);
  height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  border-radius: 12px;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-backdrop,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-backdrop {
  padding: 0;
  align-items: stretch;
  justify-content: stretch;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-dialog,
:host([data-agy-compact-viewport="true"]) .cc-modal-dialog-wide,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-dialog,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-dialog-wide {
  width: 100%;
  max-width: 100%;
  height: 100%;
  max-height: 100%;
  border-radius: 0;
  border: none;
  animation: none;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-header,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-header {
  padding: 10px 12px;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
:host([data-agy-compact-viewport="true"]) .cc-back-to-list-btn,
:host-context(html[data-agy-compact-viewport="true"]) .cc-back-to-list-btn {
  display: inline-flex;
  min-height: 32px;
  height: auto;
  padding: 4px 10px;
  flex-shrink: 0;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-body,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-body {
  padding: 12px;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-footer,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-footer {
  padding: 10px 12px calc(10px + var(--ag-safe-bottom, 36px)) 12px;
  flex-wrap: wrap;
  gap: 8px;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-footer > .cc-foot-actions,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-footer > .cc-foot-actions {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
:host([data-agy-compact-viewport="true"]) .cc-modal-footer .cc-btn,
:host-context(html[data-agy-compact-viewport="true"]) .cc-modal-footer .cc-btn {
  flex: 1 1 auto;
  min-height: 36px;
}
:host([data-agy-compact-viewport="true"]) .cc-form-row,
:host([data-agy-compact-viewport="true"]) .cc-market-row,
:host([data-agy-compact-viewport="true"]) .cc-tool-edit-row,
:host-context(html[data-agy-compact-viewport="true"]) .cc-form-row,
:host-context(html[data-agy-compact-viewport="true"]) .cc-market-row,
:host-context(html[data-agy-compact-viewport="true"]) .cc-tool-edit-row {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}
:host([data-agy-compact-viewport="true"]) .cc-kv-row,
:host-context(html[data-agy-compact-viewport="true"]) .cc-kv-row {
  grid-template-columns: minmax(0, 1fr) auto;
}
:host([data-agy-compact-viewport="true"]) .cc-kv-row > :first-child,
:host-context(html[data-agy-compact-viewport="true"]) .cc-kv-row > :first-child {
  grid-column: 1 / -1;
}
@media (prefers-reduced-motion: reduce) {
  .cc-overlay-dialog,
  .cc-modal-dialog,
  .cc-spinner {
    animation: none !important;
  }
  .cc-progress-fill,
  .cc-input,
  .cc-seg-btn,
  .cc-filter-chip,
  .cc-btn,
  .cc-btn-tooltip,
  .cc-icon-btn,
  .cc-asset-card,
  .cc-toggle input[type="checkbox"],
  .cc-toggle input[type="checkbox"]::after,
  .cc-native-pill-btn,
  .cc-header-switch,
  .cc-header-switch-thumb,
  .cc-header-switch-tooltip,
  .cc-repo-group-toggle,
  .cc-repo-chevron {
    transition: none !important;
  }
}
`;

/**
 * Compact Shadow DOM stylesheet dedicated to the single native-view Toggle switch
 * anchored to the right of the native "Installed / 已安装" tab option.
 * Explicitly keeps :host auto-sized so it never stretches across the native header.
 */
const NATIVE_TOGGLE_SHADOW_CSS = `
:host {
  --cc-primary: var(--primary, #007acc);
  --cc-card: var(--card, #1c1c1e);
  --cc-card-border: var(--card-border, rgba(255, 255, 255, 0.14));
  --cc-text: var(--foreground, #e4e4e7);
  --cc-switch-track: rgba(255, 255, 255, 0.22);
  --cc-switch-track-hover: rgba(255, 255, 255, 0.30);
  --cc-switch-border: rgba(255, 255, 255, 0.12);
  --cc-switch-thumb: #ffffff;
  --cc-tooltip-bg: var(--popover, var(--card, #18181b));
  --cc-tooltip-fg: var(--popover-foreground, var(--foreground, #f4f4f5));
  --cc-tooltip-border: var(--border, rgba(255, 255, 255, 0.14));
  --cc-tooltip-shadow: 0 8px 20px rgba(0, 0, 0, 0.38);
  --cc-focus-ring: var(--nux-focus-ring, rgba(0, 122, 204, 0.45));
  --cc-ease: var(--ease-cubic-out, cubic-bezier(0.23, 1, 0.32, 1));

  display: inline-flex;
  align-items: center;
  width: auto;
  height: auto;
  overflow: visible;
  font-family: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif);
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
}

:host([data-agy-theme="light"]) {
  --cc-primary: var(--primary, #2f75c3);
  --cc-card: var(--card, #ffffff);
  --cc-card-border: var(--card-border, rgba(10, 10, 12, 0.10));
  --cc-text: var(--foreground, #0a0a0c);
  --cc-switch-track: rgba(10, 10, 12, 0.18);
  --cc-switch-track-hover: rgba(10, 10, 12, 0.26);
  --cc-switch-border: rgba(10, 10, 12, 0.08);
  --cc-switch-thumb: #ffffff;
  --cc-tooltip-bg: var(--popover, var(--card, #ffffff));
  --cc-tooltip-fg: var(--popover-foreground, var(--foreground, #0a0a0c));
  --cc-tooltip-border: var(--border, rgba(10, 10, 12, 0.10));
  --cc-tooltip-shadow: 0 6px 18px rgba(10, 10, 12, 0.14), 0 1px 3px rgba(10, 10, 12, 0.06);
}

* {
  box-sizing: border-box;
}

.cc-native-switch-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}

.cc-native-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 36px;
  height: 20px;
  padding: 0;
  margin: 0;
  border-radius: 9999px;
  border: 1px solid var(--cc-switch-border);
  background: var(--cc-switch-track);
  cursor: pointer;
  flex-shrink: 0;
  appearance: none;
  -webkit-appearance: none;
  outline: none;
  transition: background-color 160ms var(--cc-ease), border-color 160ms var(--cc-ease), box-shadow 160ms var(--cc-ease);
}

.cc-native-switch:hover {
  background: var(--cc-switch-track-hover);
}

.cc-native-switch:focus-visible {
  box-shadow: 0 0 0 2px var(--cc-focus-ring);
}

.cc-native-switch[aria-checked="true"],
.cc-native-switch[data-checked="true"] {
  background: var(--cc-primary);
  border-color: transparent;
}

.cc-native-switch[aria-checked="true"]:hover,
.cc-native-switch[data-checked="true"]:hover {
  filter: brightness(1.06);
}

.cc-native-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--cc-switch-thumb);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
  pointer-events: none;
  transition: transform 160ms var(--cc-ease);
}

.cc-native-switch[aria-checked="true"] .cc-native-switch-thumb,
.cc-native-switch[data-checked="true"] .cc-native-switch-thumb {
  transform: translateX(16px);
}

.cc-native-switch-tooltip {
  position: absolute;
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%) translateY(-2px);
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--cc-tooltip-bg);
  color: var(--cc-tooltip-fg);
  border: 1px solid var(--cc-tooltip-border);
  box-shadow: var(--cc-tooltip-shadow);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity 120ms var(--cc-ease), transform 120ms var(--cc-ease), visibility 120ms var(--cc-ease);
  z-index: 60;
}

:host([data-tooltip-align="end"]) .cc-native-switch-tooltip {
  left: auto;
  right: 0;
  transform: translateY(-2px);
}

.cc-native-switch-wrap:hover .cc-native-switch-tooltip,
.cc-native-switch:focus-visible + .cc-native-switch-tooltip {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}

:host([data-tooltip-align="end"]) .cc-native-switch-wrap:hover .cc-native-switch-tooltip,
:host([data-tooltip-align="end"]) .cc-native-switch:focus-visible + .cc-native-switch-tooltip {
  transform: translateY(0);
}

@media (prefers-reduced-motion: reduce) {
  .cc-native-switch,
  .cc-native-switch-thumb,
  .cc-native-switch-tooltip {
    transition: none !important;
  }
}
`;

module.exports = {
  HOST_TOGGLE_CSS,
  POPOVER_CSS,
  SHADOW_CSS,
  NATIVE_TOGGLE_SHADOW_CSS
};
