'use strict';

/**
 * Shadow DOM isolated stylesheets for @agy-daddy/plugin-viewer.
 * Uses Antigravity host CSS variables with strictly compliant semantic colors.
 */

const REDUCED_MOTION_CSS = `
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;

const VIEWER_HEADER_STYLES = `
:host {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 6px;
  flex-shrink: 0;
  color-scheme: light dark;
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 11px;
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  box-sizing: border-box;
}
* {
  box-sizing: border-box;
}
.agy-v-capsule {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.agy-v-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.1)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), background 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}
.agy-v-pill-btn:hover {
  border-color: var(--ag-accent-border-hover, light-dark(rgba(124, 58, 237, 0.4), rgba(167, 139, 250, 0.44)));
  background: var(--ag-accent-bg-hover, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
}
.agy-v-pill-btn:focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #a78bfa));
  outline-offset: 1px;
}
.agy-v-pill-btn[data-active="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.16)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-weight: 600;
}
.agy-v-stat-add {
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.agy-v-stat-del {
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
@media (max-width: 600px) {
  :host {
    max-width: 100%;
    min-width: 0;
    margin-left: 4px;
  }
  .agy-v-capsule {
    flex-wrap: wrap;
    max-width: 100%;
    gap: 4px;
  }
  .agy-v-pill-btn {
    min-height: 32px;
    height: auto;
    padding: 4px 8px;
    max-width: 100%;
  }
}
:host([data-agy-compact-viewport="true"]),
:host-context(html[data-agy-compact-viewport="true"]) {
  max-width: 100%;
  min-width: 0;
  margin-left: 4px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-capsule,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-capsule {
  flex-wrap: wrap;
  max-width: 100%;
  gap: 4px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-pill-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-pill-btn {
  min-height: 32px;
  height: auto;
  padding: 4px 8px;
  max-width: 100%;
}
` + REDUCED_MOTION_CSS;

const VIEWER_STAGE_STYLES = `
:host {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex: 1 1 auto;
  overflow: hidden;
  color-scheme: light dark;
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  background: var(--ag-bg-panel, light-dark(#ffffff, #101012));
  box-sizing: border-box;
}
* {
  box-sizing: border-box;
}
.agy-v-stage-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  outline: none;
  position: relative;
}
.agy-v-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 7px 12px;
  min-height: 38px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.18)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  flex-shrink: 0;
}
.agy-v-toolbar-sub {
  padding: 5px 12px;
  min-height: 34px;
  background: var(--ag-bg-panel, light-dark(#ffffff, #121215));
}
.agy-v-toolbar-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.agy-v-toolbar-sep {
  width: 1px;
  height: 16px;
  background: var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  margin: 0 2px;
  flex-shrink: 0;
}
.agy-v-toolbar-spacer {
  flex: 1 1 auto;
  min-width: 8px;
}
.agy-v-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.08)));
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  white-space: nowrap;
  transition: background 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}
.agy-v-btn:hover:not(:disabled) {
  background: var(--ag-accent-bg-hover, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
  border-color: var(--ag-accent-border-hover, light-dark(rgba(124, 58, 237, 0.38), rgba(167, 139, 250, 0.42)));
}
.agy-v-btn:focus-visible,
.agy-v-input:focus-visible,
.agy-v-select:focus-visible,
.agy-v-range:focus-visible,
.agy-v-diff-expand:focus-visible,
.agy-v-drawer-item:focus-visible,
.agy-v-csv-td:focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #a78bfa));
  outline-offset: 1px;
}
.agy-v-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.agy-v-btn[data-active="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.16)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-weight: 600;
}
.agy-v-btn-primary {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-weight: 600;
}
.agy-v-btn-danger {
  border-color: var(--ag-ring-danger, #ef4444);
  background: rgba(239, 68, 68, 0.12);
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
  font-weight: 600;
}
.agy-v-input,
.agy-v-select {
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-input, light-dark(#ffffff, rgba(255, 255, 255, 0.06)));
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  font-size: 11px;
  outline: none;
}
.agy-v-input:focus,
.agy-v-select:focus {
  border-color: var(--ag-effective-accent, #a78bfa);
}
.agy-v-range {
  accent-color: var(--ag-effective-accent, #a78bfa);
  cursor: pointer;
  height: 20px;
}
.agy-v-label-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}
.agy-v-label-check input[type="checkbox"] {
  accent-color: var(--ag-effective-accent, #a78bfa);
  margin: 0;
}
.agy-v-badge {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.2)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.08)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-v-banner-warn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  font-size: 11px;
  background: rgba(245, 158, 11, 0.14);
  border-bottom: 1px solid var(--ag-ring-warn, #f59e0b);
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  flex-shrink: 0;
}
.agy-v-card-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  padding: 28px 16px;
  margin: auto;
  max-width: 440px;
  width: 100%;
}
.agy-v-card {
  width: 100%;
  padding: 20px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
}
.agy-v-card-danger {
  background: rgba(239, 68, 68, 0.1);
  border-color: var(--ag-ring-danger, #ef4444);
}
.agy-v-card-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  font-size: 15px;
  font-weight: 700;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.05), rgba(161, 161, 170, 0.1)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-v-card-danger .agy-v-card-icon {
  border-color: var(--ag-ring-danger, #ef4444);
  background: rgba(239, 68, 68, 0.14);
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-v-card-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
}
.agy-v-card-desc {
  font-size: 12px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  line-height: 1.55;
  max-width: 38ch;
}
.agy-v-card-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}

/* Media Viewer */
.agy-v-media-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px;
  gap: 10px;
}
.agy-v-media-video-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  background: #09090b;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.18)));
  overflow: hidden;
  min-height: 160px;
  max-height: 360px;
}
.agy-v-media-el {
  max-width: 100%;
  max-height: 360px;
  width: 100%;
  outline: none;
}
.agy-v-waveform-wrap {
  position: relative;
  height: 64px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.2)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  cursor: pointer;
  overflow: hidden;
  flex-shrink: 0;
}
.agy-v-waveform-canvas {
  width: 100%;
  height: 100%;
  display: block;
}
.agy-v-marker-pin {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ag-effective-accent, #a78bfa);
  cursor: pointer;
}
.agy-v-marker-pin[data-tone="warn"] {
  background: var(--ag-ring-warn, #f59e0b);
}
.agy-v-marker-pin[data-tone="danger"] {
  background: var(--ag-ring-danger, #ef4444);
}
.agy-v-marker-pin[data-tone="info"] {
  background: var(--ag-text-success, light-dark(#15803d, #4ade80));
}
.agy-v-markers-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.18)));
  border-radius: 8px;
  padding: 10px;
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
}
.agy-v-marker-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 6px;
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(255, 255, 255, 0.04)));
}

/* CSV Viewer */
.agy-v-csv-viewport {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  position: relative;
  background: var(--ag-bg-panel, light-dark(#ffffff, #101012));
}
.agy-v-csv-spacer {
  position: relative;
  width: max-content;
  min-width: 100%;
}
.agy-v-csv-table {
  border-collapse: collapse;
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  width: max-content;
  min-width: 100%;
}
.agy-v-csv-thead {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
}
.agy-v-csv-th,
.agy-v-csv-td {
  height: 28px;
  max-height: 28px;
  padding: 0 10px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.14)));
  border-right: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.08), rgba(161, 161, 170, 0.1)));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
  text-align: left;
  cursor: pointer;
}
.agy-v-csv-th {
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.18), rgba(161, 161, 170, 0.24)));
  cursor: default;
}
.agy-v-csv-row:nth-child(even) .agy-v-csv-td:not(.agy-v-csv-rownum) {
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.02), rgba(255, 255, 255, 0.02)));
}
.agy-v-csv-row:hover .agy-v-csv-td {
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.06), rgba(167, 139, 250, 0.08)));
}
.agy-v-csv-rownum {
  position: sticky;
  left: 0;
  z-index: 2;
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  color: var(--ag-text-secondary, light-dark(#475569, #91919a));
  width: 56px;
  min-width: 56px;
  text-align: right;
  cursor: default;
}
.agy-v-csv-thead .agy-v-csv-rownum {
  z-index: 4;
}
.agy-v-csv-mark {
  background: rgba(245, 158, 11, 0.35);
  color: inherit;
  border-radius: 2px;
}
.agy-v-popover {
  position: absolute;
  right: 12px;
  bottom: 12px;
  width: min(440px, calc(100% - 24px));
  max-height: 55%;
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.18), rgba(161, 161, 170, 0.28)));
  background: var(--ag-bg-card, light-dark(#ffffff, #18181b));
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
  z-index: 10;
  overflow: hidden;
  overscroll-behavior: contain;
}
.agy-v-popover-body {
  padding: 12px;
  overflow: auto;
  overscroll-behavior: contain;
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}

/* SVG Viewer */
.agy-v-svg-canvas {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: grab;
  user-select: none;
}
.agy-v-svg-canvas:active {
  cursor: grabbing;
}
.agy-v-svg-canvas[data-bg="checkerboard"] {
  background-color: light-dark(#f1f5f9, #1c1c1f);
  background-image:
    linear-gradient(45deg, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.06)) 25%, transparent 25%),
    linear-gradient(-45deg, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.06)) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.06)) 75%),
    linear-gradient(-45deg, transparent 75%, light-dark(rgba(15, 23, 42, 0.06), rgba(255, 255, 255, 0.06)) 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}
.agy-v-svg-canvas[data-bg="light"] {
  background: #ffffff;
}
.agy-v-svg-canvas[data-bg="dark"] {
  background: #18181b;
}
.agy-v-svg-img {
  display: block;
  pointer-events: none;
  max-width: none;
  max-height: none;
  transform-origin: center center;
}
.agy-v-source-pre {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  margin: 0;
  padding: 14px;
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.55;
  white-space: pre;
}

/* Font Viewer */
.agy-v-font-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.agy-v-font-body[data-backdrop="light"] {
  background: #ffffff;
  color: #0f172a;
}
.agy-v-font-body[data-backdrop="dark"] {
  background: #101012;
  color: #f4f4f5;
}
.agy-v-font-waterfall {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.agy-v-font-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 10px;
  border-bottom: 1px solid light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.16));
}
.agy-v-font-size-tag {
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-family: var(--ag-font-mono, ui-monospace, monospace);
  font-variant-numeric: tabular-nums;
}
.agy-v-font-body[data-backdrop="light"] .agy-v-font-size-tag {
  color: #475569;
}
.agy-v-font-body[data-backdrop="dark"] .agy-v-font-size-tag {
  color: #a1a1aa;
}
.agy-v-glyph-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
  gap: 6px;
}
.agy-v-glyph-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  border: 1px solid light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22));
  border-radius: 6px;
  padding: 4px;
  text-align: center;
  font-size: 18px;
}

/* Git Diff Viewer */
.agy-v-diff-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.agy-v-hunk-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px;
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.08)));
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.16)));
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.16)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 11px;
}
.agy-v-diff-expand {
  width: 100%;
  border: none;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.14)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.03), rgba(161, 161, 170, 0.05)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  padding: 4px 12px;
  text-align: left;
  font-size: 11px;
  cursor: pointer;
}
.agy-v-diff-expand:hover {
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.08), rgba(167, 139, 250, 0.12)));
}
.agy-v-diff-line {
  display: grid;
  grid-template-columns: 44px 44px 20px minmax(0, 1fr);
  align-items: start;
  padding: 1px 10px 1px 0;
  border-left: 3px solid transparent;
  white-space: pre-wrap;
  word-break: break-all;
}
.agy-v-diff-line[data-type="add"] {
  background: light-dark(rgba(22, 163, 74, 0.11), rgba(34, 197, 94, 0.14));
  border-left-color: var(--ag-text-success, light-dark(#15803d, #4ade80));
}
.agy-v-diff-line[data-type="del"] {
  background: light-dark(rgba(220, 38, 38, 0.11), rgba(239, 68, 68, 0.14));
  border-left-color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-v-diff-split-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  border-bottom: 1px solid light-dark(rgba(15, 23, 42, 0.06), rgba(161, 161, 170, 0.08));
}
.agy-v-diff-split-cell {
  display: grid;
  grid-template-columns: 40px 16px minmax(0, 1fr);
  min-width: 0;
  padding: 1px 6px 1px 0;
  border-left: 3px solid transparent;
  border-right: 1px solid light-dark(rgba(15, 23, 42, 0.08), rgba(161, 161, 170, 0.12));
  white-space: pre-wrap;
  word-break: break-all;
}
.agy-v-diff-split-cell[data-type="add"] {
  background: light-dark(rgba(22, 163, 74, 0.11), rgba(34, 197, 94, 0.14));
  border-left-color: var(--ag-text-success, light-dark(#15803d, #4ade80));
}
.agy-v-diff-split-cell[data-type="del"] {
  background: light-dark(rgba(220, 38, 38, 0.11), rgba(239, 68, 68, 0.14));
  border-left-color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-v-ln {
  color: var(--ag-text-secondary, light-dark(#64748b, #8e8e98));
  text-align: right;
  padding-right: 8px;
  user-select: none;
}
.agy-v-sigil {
  text-align: center;
  user-select: none;
  font-weight: 600;
}
.agy-v-diff-line[data-type="add"] .agy-v-sigil,
.agy-v-diff-split-cell[data-type="add"] .agy-v-sigil {
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
}
.agy-v-diff-line[data-type="del"] .agy-v-sigil,
.agy-v-diff-split-cell[data-type="del"] .agy-v-sigil {
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-v-word-add {
  background: light-dark(rgba(22, 163, 74, 0.24), rgba(34, 197, 94, 0.28));
  border-radius: 2px;
}
.agy-v-word-del {
  background: light-dark(rgba(220, 38, 38, 0.24), rgba(239, 68, 68, 0.28));
  border-radius: 2px;
}
.agy-v-drawer-list {
  max-height: 210px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.18)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  flex-shrink: 0;
}
.agy-v-drawer-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: none;
  border-bottom: 1px solid light-dark(rgba(15, 23, 42, 0.08), rgba(161, 161, 170, 0.1));
  background: transparent;
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  padding: 6px 12px;
  text-align: left;
  font-size: 11px;
  cursor: pointer;
}
.agy-v-drawer-item:hover,
.agy-v-drawer-item[data-selected="true"] {
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.14)));
}
.agy-v-status-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  flex-shrink: 0;
}
@media (max-width: 600px) {
  .agy-v-toolbar {
    padding: 6px 8px;
    gap: 6px;
  }
  .agy-v-toolbar-sub {
    padding: 5px 8px;
  }
  .agy-v-btn,
  .agy-v-select,
  .agy-v-input {
    min-height: 32px;
    height: auto;
    padding: 4px 9px;
    max-width: 100%;
    min-width: 0;
  }
  .agy-v-badge {
    max-width: min(210px, 100%);
  }
  .agy-v-diff-scroll {
    -webkit-overflow-scrolling: touch;
    padding-bottom: var(--ag-safe-bottom, 36px);
  }
  .agy-v-diff-line {
    grid-template-columns: 30px 30px 16px minmax(0, max-content);
    white-space: pre;
    word-break: normal;
    min-width: 100%;
    width: max-content;
    padding-right: 12px;
  }
  .agy-v-ln {
    padding-right: 4px;
    font-size: 10px;
  }
  .agy-v-hunk-bar {
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 8px;
  }
  .agy-v-drawer-list {
    max-height: 150px;
  }
  .agy-v-drawer-item {
    min-height: 36px;
    padding: 6px 8px;
    flex-wrap: wrap;
  }
  .agy-v-csv-rownum {
    width: 40px;
    min-width: 40px;
  }
  .agy-v-csv-viewport,
  .agy-v-media-body,
  .agy-v-font-body {
    padding-bottom: var(--ag-safe-bottom, 36px);
  }
  .agy-v-popover {
    left: 8px;
    right: 8px;
    bottom: calc(8px + var(--ag-safe-bottom, 36px));
    width: auto;
    max-height: 58%;
  }
  .agy-v-media-video-wrap {
    max-height: min(360px, 42vh);
  }
  .agy-v-media-el {
    max-height: min(360px, 42vh);
    width: auto;
    max-width: 100%;
    height: auto;
  }
}
:host([data-agy-compact-viewport="true"]) .agy-v-toolbar,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-toolbar {
  padding: 6px 8px;
  gap: 6px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-toolbar-sub,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-toolbar-sub {
  padding: 5px 8px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-btn,
:host([data-agy-compact-viewport="true"]) .agy-v-select,
:host([data-agy-compact-viewport="true"]) .agy-v-input,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-select,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-input {
  min-height: 32px;
  height: auto;
  padding: 4px 9px;
  max-width: 100%;
  min-width: 0;
}
:host([data-agy-compact-viewport="true"]) .agy-v-badge,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-badge {
  max-width: min(210px, 100%);
}
:host([data-agy-compact-viewport="true"]) .agy-v-diff-scroll,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-diff-scroll {
  -webkit-overflow-scrolling: touch;
  padding-bottom: var(--ag-safe-bottom, 36px);
}
:host([data-agy-compact-viewport="true"]) .agy-v-diff-line,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-diff-line {
  grid-template-columns: 30px 30px 16px minmax(0, max-content);
  white-space: pre;
  word-break: normal;
  min-width: 100%;
  width: max-content;
  padding-right: 12px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-ln,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-ln {
  padding-right: 4px;
  font-size: 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-hunk-bar,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-hunk-bar {
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 8px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-drawer-list,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-drawer-list {
  max-height: 150px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-drawer-item,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-drawer-item {
  min-height: 36px;
  padding: 6px 8px;
  flex-wrap: wrap;
}
:host([data-agy-compact-viewport="true"]) .agy-v-csv-rownum,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-csv-rownum {
  width: 40px;
  min-width: 40px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-csv-viewport,
:host([data-agy-compact-viewport="true"]) .agy-v-media-body,
:host([data-agy-compact-viewport="true"]) .agy-v-font-body,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-csv-viewport,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-media-body,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-font-body {
  padding-bottom: var(--ag-safe-bottom, 36px);
}
:host([data-agy-compact-viewport="true"]) .agy-v-popover,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-popover {
  left: 8px;
  right: 8px;
  bottom: calc(8px + var(--ag-safe-bottom, 36px));
  width: auto;
  max-height: 58%;
}
:host([data-agy-compact-viewport="true"]) .agy-v-media-video-wrap,
:host([data-agy-short-viewport="true"]) .agy-v-media-video-wrap,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-media-video-wrap,
:host-context(html[data-agy-short-viewport="true"]) .agy-v-media-video-wrap {
  max-height: min(360px, 42vh);
}
:host([data-agy-compact-viewport="true"]) .agy-v-media-el,
:host([data-agy-short-viewport="true"]) .agy-v-media-el,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-media-el,
:host-context(html[data-agy-short-viewport="true"]) .agy-v-media-el {
  max-height: min(360px, 42vh);
  width: auto;
  max-width: 100%;
  height: auto;
}
` + REDUCED_MOTION_CSS;

const DELIVERY_BAR_CSS = `
.agy-v-delivery-root {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  position: relative;
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  box-sizing: border-box;
}
.agy-v-delivery-root *,
.agy-v-delivery-root *::before,
.agy-v-delivery-root *::after {
  box-sizing: border-box;
}
.agy-v-delivery-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 36px;
  min-height: 34px;
  max-height: 40px;
  padding: 0 10px;
  min-width: 0;
}
.agy-v-delivery-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-v-delivery-branch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
}
.agy-v-delivery-stat {
  white-space: nowrap;
  flex-shrink: 0;
}
.agy-v-delivery-stat-warn {
  color: var(--ag-ring-warn, light-dark(#d97706, #f59e0b));
}
.agy-v-delivery-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  position: relative;
}
.agy-v-delivery-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.08)));
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  white-space: nowrap;
}
.agy-v-delivery-btn:hover:not(:disabled) {
  background: var(--ag-accent-bg-hover, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
  border-color: var(--ag-accent-border-hover, light-dark(rgba(124, 58, 237, 0.38), rgba(167, 139, 250, 0.42)));
}
.agy-v-delivery-btn:focus-visible,
.agy-v-delivery-input:focus-visible,
.agy-v-delivery-textarea:focus-visible,
.agy-v-delivery-select:focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #a78bfa));
  outline-offset: 1px;
}
.agy-v-delivery-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.agy-v-delivery-btn-primary {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
  font-weight: 600;
}
.agy-v-delivery-btn[data-active="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.14), rgba(167, 139, 250, 0.22)));
  font-weight: 600;
}
.agy-v-delivery-overflow-menu {
  position: absolute;
  right: 0;
  bottom: 30px;
  z-index: 20;
  min-width: 132px;
  padding: 4px;
  border-radius: 7px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.18), rgba(161, 161, 170, 0.26)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #18181b));
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.24);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.agy-v-delivery-overflow-item {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.agy-v-delivery-overflow-item:hover:not(:disabled) {
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.16)));
}
.agy-v-delivery-overflow-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.agy-v-delivery-drawer-form {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.2)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #121215));
  max-height: 290px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.agy-v-delivery-form-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 600;
}
.agy-v-delivery-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.agy-v-delivery-pill {
  height: 21px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: transparent;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 11px;
  cursor: pointer;
}
.agy-v-delivery-pill[data-active="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-weight: 600;
}
.agy-v-delivery-input,
.agy-v-delivery-textarea,
.agy-v-delivery-select {
  width: 100%;
  border-radius: 5px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-input, light-dark(#ffffff, rgba(255, 255, 255, 0.06)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-family: inherit;
  font-size: 11px;
  padding: 5px 8px;
}
.agy-v-delivery-textarea {
  resize: vertical;
  min-height: 46px;
}
.agy-v-delivery-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.agy-v-delivery-hint {
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-v-delivery-hint-warn {
  color: var(--ag-ring-warn, light-dark(#d97706, #f59e0b));
}
.agy-v-delivery-banner {
  padding: 7px 9px;
  border-radius: 6px;
  font-size: 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.09)));
}
.agy-v-delivery-banner-warn {
  border-color: var(--ag-ring-warn, light-dark(#d97706, #f59e0b));
  background: light-dark(rgba(217, 119, 6, 0.08), rgba(245, 158, 11, 0.12));
}
.agy-v-delivery-banner-success {
  border-color: var(--ag-text-success, light-dark(#15803d, #4ade80));
  background: light-dark(rgba(21, 128, 61, 0.08), rgba(74, 222, 128, 0.12));
}
.agy-v-delivery-banner-danger {
  border-color: var(--ag-ring-danger, #ef4444);
  background: light-dark(rgba(220, 38, 38, 0.08), rgba(239, 68, 68, 0.14));
}
@media (max-width: 600px) {
  .agy-v-delivery-root {
    padding-bottom: var(--ag-safe-bottom, 36px);
  }
  .agy-v-delivery-bar {
    height: auto;
    max-height: none;
    min-height: 40px;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 8px 10px;
  }
  .agy-v-delivery-meta {
    flex-wrap: wrap;
  }
  .agy-v-delivery-branch {
    max-width: 100%;
  }
  .agy-v-delivery-actions {
    width: 100%;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
  }
  .agy-v-delivery-actions .agy-v-delivery-btn {
    min-height: 32px;
    height: auto;
    padding: 6px 10px;
    flex: 1 1 auto;
  }
  .agy-v-delivery-drawer-form {
    max-height: min(320px, calc(100vh - 140px - var(--ag-safe-bottom, 36px)));
    padding: 10px;
  }
  .agy-v-delivery-input,
  .agy-v-delivery-textarea,
  .agy-v-delivery-select {
    width: 100%;
    min-height: 36px;
    font-size: 12px;
  }
  .agy-v-delivery-drawer-form .agy-v-delivery-btn-primary {
    width: 100%;
    min-height: 36px;
    height: auto;
    padding: 8px 12px;
  }
  .agy-v-delivery-pill {
    min-height: 28px;
    height: auto;
    padding: 3px 10px;
  }
  .agy-v-delivery-overflow-item {
    min-height: 36px;
    padding: 8px 10px;
  }
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-root,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-root,
html[data-agy-compact-viewport="true"] .agy-v-delivery-root,
:host([data-agy-short-viewport="true"]) .agy-v-delivery-root,
:host-context(html[data-agy-short-viewport="true"]) .agy-v-delivery-root,
html[data-agy-short-viewport="true"] .agy-v-delivery-root {
  padding-bottom: var(--ag-safe-bottom, 36px);
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-bar,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-bar,
html[data-agy-compact-viewport="true"] .agy-v-delivery-bar {
  height: auto;
  max-height: none;
  min-height: 40px;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  padding: 8px 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-meta,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-meta,
html[data-agy-compact-viewport="true"] .agy-v-delivery-meta {
  flex-wrap: wrap;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-branch,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-branch,
html[data-agy-compact-viewport="true"] .agy-v-delivery-branch {
  max-width: 100%;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-actions,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-actions,
html[data-agy-compact-viewport="true"] .agy-v-delivery-actions {
  width: 100%;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-actions .agy-v-delivery-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-actions .agy-v-delivery-btn,
html[data-agy-compact-viewport="true"] .agy-v-delivery-actions .agy-v-delivery-btn {
  min-height: 32px;
  height: auto;
  padding: 6px 10px;
  flex: 1 1 auto;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-drawer-form,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-drawer-form,
html[data-agy-compact-viewport="true"] .agy-v-delivery-drawer-form {
  max-height: min(320px, calc(100vh - 140px - var(--ag-safe-bottom, 36px)));
  padding: 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-input,
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-textarea,
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-select,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-input,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-textarea,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-select,
html[data-agy-compact-viewport="true"] .agy-v-delivery-input,
html[data-agy-compact-viewport="true"] .agy-v-delivery-textarea,
html[data-agy-compact-viewport="true"] .agy-v-delivery-select {
  width: 100%;
  min-height: 36px;
  font-size: 12px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-drawer-form .agy-v-delivery-btn-primary,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-drawer-form .agy-v-delivery-btn-primary,
html[data-agy-compact-viewport="true"] .agy-v-delivery-drawer-form .agy-v-delivery-btn-primary {
  width: 100%;
  min-height: 36px;
  height: auto;
  padding: 8px 12px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-pill,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-pill,
html[data-agy-compact-viewport="true"] .agy-v-delivery-pill {
  min-height: 28px;
  height: auto;
  padding: 3px 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-v-delivery-overflow-item,
:host-context(html[data-agy-compact-viewport="true"]) .agy-v-delivery-overflow-item,
html[data-agy-compact-viewport="true"] .agy-v-delivery-overflow-item {
  min-height: 36px;
  padding: 8px 10px;
}
`;

const VIEWER_DELIVERY_STYLES = DELIVERY_BAR_CSS + REDUCED_MOTION_CSS;

const VIEWER_DRAWER_STYLES = `
:host {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 260px;
  flex: 1 1 auto;
  overflow: hidden;
  color-scheme: light dark;
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.2)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #101012));
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  box-sizing: border-box;
}
` + VIEWER_STAGE_STYLES + DELIVERY_BAR_CSS;

const ARTIFACT_RESULT_STYLES = `
:host {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color-scheme: light dark;
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  line-height: 1.5;
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  background: var(--ag-bg-panel, light-dark(#ffffff, #101012));
  box-sizing: border-box;
}
* {
  box-sizing: border-box;
}
.agy-ar-root {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.agy-ar-topbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.18)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  flex-shrink: 0;
}
.agy-ar-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  background: transparent;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.agy-ar-tab[aria-selected="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.16)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-weight: 600;
}
.agy-ar-tab:focus-visible,
.agy-ar-btn:focus-visible,
.agy-ar-file-btn:focus-visible,
.agy-ar-history-item:focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #a78bfa));
  outline-offset: 1px;
}
.agy-ar-spacer {
  flex: 1 1 auto;
  min-width: 4px;
}
.agy-ar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.1)));
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.agy-ar-btn:hover {
  border-color: var(--ag-accent-border-hover, light-dark(rgba(124, 58, 237, 0.4), rgba(167, 139, 250, 0.44)));
  background: var(--ag-accent-bg-hover, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.18)));
}
.agy-ar-btn[data-primary="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.2)));
  font-weight: 600;
}
.agy-ar-btn[data-danger="true"] {
  border-color: var(--ag-ring-danger, rgba(239, 68, 68, 0.45));
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-ar-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.agy-ar-meta-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.2)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
}
.agy-ar-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.agy-ar-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  overflow-wrap: anywhere;
}
.agy-ar-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.agy-ar-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.12)));
  color: var(--ag-text-secondary, light-dark(#475569, #d4d4d8));
  white-space: nowrap;
}
.agy-ar-badge[data-tone="accent"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.08), rgba(167, 139, 250, 0.14)));
}
.agy-ar-badge[data-status="completed"] {
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
  border-color: var(--ag-text-success, light-dark(rgba(21, 128, 61, 0.35), rgba(74, 222, 128, 0.35)));
}
.agy-ar-badge[data-status="partial"],
.agy-ar-badge[data-status="blocked"] {
  color: var(--ag-text-warning, light-dark(#b45309, #fbbf24));
  border-color: var(--ag-text-warning, light-dark(rgba(180, 83, 9, 0.35), rgba(251, 191, 36, 0.35)));
}
.agy-ar-badge[data-status="error"] {
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
  border-color: var(--ag-ring-danger, light-dark(rgba(220, 38, 38, 0.35), rgba(248, 113, 113, 0.35)));
}
.agy-ar-path-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-ar-path-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.agy-ar-notice {
  padding: 7px 10px;
  border-radius: 6px;
  font-size: 11px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.12)));
  overflow-wrap: anywhere;
}
.agy-ar-notice[data-tone="error"] {
  border-color: var(--ag-ring-danger, rgba(239, 68, 68, 0.45));
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-ar-notice[data-tone="success"] {
  border-color: var(--ag-text-success, rgba(74, 222, 128, 0.4));
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
}
.agy-ar-confirm {
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.08), rgba(167, 139, 250, 0.14)));
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 11px;
}
.agy-ar-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.agy-ar-section-title {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-ar-md-body {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.16)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #16161a));
  overflow-wrap: anywhere;
}
.agy-ar-md-h {
  margin: 8px 0 4px;
  font-weight: 600;
  line-height: 1.35;
}
.agy-ar-md-h:first-child { margin-top: 0; }
.agy-ar-md-h1 { font-size: 14px; }
.agy-ar-md-h2 { font-size: 13px; }
.agy-ar-md-h3, .agy-ar-md-h4 { font-size: 12px; }
.agy-ar-md-p { margin: 0 0 6px; }
.agy-ar-md-p:last-child { margin-bottom: 0; }
.agy-ar-md-list { margin: 4px 0 6px; padding-left: 18px; }
.agy-ar-md-quote {
  margin: 6px 0;
  padding: 4px 8px;
  border-left: 3px solid var(--ag-effective-accent, #a78bfa);
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-ar-md-pre {
  margin: 6px 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--ag-bg-panel, light-dark(#f1f5f9, #0c0c0e));
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.16)));
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  overflow-x: auto;
}
.agy-ar-inline-code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.06), rgba(161, 161, 170, 0.16)));
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
}
.agy-ar-link {
  color: var(--ag-effective-accent, #a78bfa);
  text-decoration: underline;
}
.agy-ar-md-hr {
  border: 0;
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.2)));
  margin: 8px 0;
}
.agy-ar-list-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.agy-ar-list-row {
  padding: 6px 9px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.16)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.agy-ar-file-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  padding: 6px 9px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.18)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  color: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.agy-ar-file-btn:hover {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.08), rgba(167, 139, 250, 0.12)));
}
.agy-ar-file-path {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--ag-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
.agy-ar-history-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  text-align: left;
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.18)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  color: inherit;
  cursor: pointer;
}
.agy-ar-history-item[data-selected="true"] {
  border-color: var(--ag-effective-accent, #a78bfa);
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.08), rgba(167, 139, 250, 0.14)));
}
.agy-ar-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.18)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  flex-shrink: 0;
}
@media (max-width: 600px) {
  .agy-ar-topbar {
    flex-wrap: wrap;
    padding: 8px 10px;
    gap: 6px;
  }
  .agy-ar-tab,
  .agy-ar-btn {
    min-height: 32px;
    height: auto;
    padding: 4px 10px;
  }
  .agy-ar-scroll {
    padding: 10px;
    gap: 10px;
  }
  .agy-ar-md-pre {
    max-width: 100%;
    overflow-x: auto;
  }
  .agy-ar-footer {
    padding: 8px 10px;
    flex-wrap: wrap;
  }
  .agy-ar-footer .agy-ar-btn {
    width: 100%;
    min-height: 36px;
  }
}
:host([data-agy-compact-viewport="true"]) .agy-ar-topbar,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-topbar {
  flex-wrap: wrap;
  padding: 8px 10px;
  gap: 6px;
}
:host([data-agy-compact-viewport="true"]) .agy-ar-tab,
:host([data-agy-compact-viewport="true"]) .agy-ar-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-tab,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-btn {
  min-height: 32px;
  height: auto;
  padding: 4px 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-ar-scroll,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-scroll {
  padding: 10px;
  gap: 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-ar-md-pre,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-md-pre {
  max-width: 100%;
  overflow-x: auto;
}
:host([data-agy-compact-viewport="true"]) .agy-ar-footer,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-footer {
  padding: 8px 10px;
  flex-wrap: wrap;
}
:host([data-agy-compact-viewport="true"]) .agy-ar-footer .agy-ar-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-ar-footer .agy-ar-btn {
  width: 100%;
  min-height: 36px;
}
` + REDUCED_MOTION_CSS;

const VIEWER_CONTEXT_MENU_STYLES = `
:host {
  position: fixed;
  inset: 0;
  z-index: 2147483640;
  pointer-events: none;
  color-scheme: light dark;
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  font-size: 12px;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
}
* {
  box-sizing: border-box;
}
.agy-cm-backdrop {
  position: fixed;
  inset: 0;
  pointer-events: auto;
  background: transparent;
}
.agy-cm-menu {
  position: fixed;
  pointer-events: auto;
  min-width: 224px;
  max-width: 300px;
  padding: 5px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #18181b));
  box-shadow: 0 10px 30px light-dark(rgba(15, 23, 42, 0.14), rgba(0, 0, 0, 0.55)),
              0 2px 6px light-dark(rgba(15, 23, 42, 0.06), rgba(0, 0, 0, 0.3));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  user-select: none;
}
.agy-cm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px 6px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.16)));
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
}
.agy-cm-filename {
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.agy-cm-pos-pill {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.16)));
  color: var(--ag-effective-accent, light-dark(#7c3aed, #a78bfa));
}
.agy-cm-deleted-banner {
  margin: 0 3px 4px;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 11px;
  line-height: 1.35;
  background: light-dark(rgba(217, 119, 6, 0.1), rgba(245, 158, 11, 0.14));
  border: 1px solid light-dark(rgba(217, 119, 6, 0.3), rgba(245, 158, 11, 0.32));
  color: var(--ag-ring-warn, light-dark(#b45309, #fbbf24));
}
.agy-cm-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  padding: 5px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.agy-cm-item:hover:not(:disabled),
.agy-cm-item[data-active="true"]:not(:disabled) {
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.1), rgba(167, 139, 250, 0.18)));
  color: var(--ag-text-primary, light-dark(#0f172a, #ffffff));
}
.agy-cm-item:focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #a78bfa));
  outline-offset: -1px;
}
.agy-cm-item:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
.agy-cm-item-main {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}
.agy-cm-item-icon {
  flex-shrink: 0;
  width: 14px;
  text-align: center;
  opacity: 0.85;
}
.agy-cm-item-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-cm-item-meta {
  flex-shrink: 0;
  font-size: 10.5px;
  color: var(--ag-text-muted, light-dark(#64748b, #8e8e98));
  font-variant-numeric: tabular-nums;
}
.agy-cm-sep {
  height: 1px;
  margin: 4px 6px;
  background: var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.1), rgba(161, 161, 170, 0.16)));
}
.agy-cm-submenu {
  position: fixed;
  pointer-events: auto;
  min-width: 204px;
  max-width: 268px;
  max-height: 320px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 5px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #18181b));
  box-shadow: 0 10px 30px light-dark(rgba(15, 23, 42, 0.14), rgba(0, 0, 0, 0.55)),
              0 2px 6px light-dark(rgba(15, 23, 42, 0.06), rgba(0, 0, 0, 0.3));
}
.agy-cm-badge {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: var(--ag-accent-bg, light-dark(rgba(124, 58, 237, 0.12), rgba(167, 139, 250, 0.2)));
  color: var(--ag-effective-accent, light-dark(#7c3aed, #a78bfa));
}
.agy-cm-toast {
  position: fixed;
  right: 18px;
  bottom: 18px;
  pointer-events: auto;
  max-width: 380px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #18181b));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  box-shadow: 0 8px 24px light-dark(rgba(15, 23, 42, 0.12), rgba(0, 0, 0, 0.45));
  font-size: 12px;
  line-height: 1.4;
}
.agy-cm-toast[data-tone="warn"] {
  border-color: var(--ag-ring-warn, light-dark(#d97706, #f59e0b));
}
.agy-cm-toast[data-tone="danger"] {
  border-color: var(--ag-ring-danger, light-dark(#dc2626, #ef4444));
}
` + REDUCED_MOTION_CSS;

module.exports = {
  VIEWER_HEADER_STYLES,
  VIEWER_STAGE_STYLES,
  VIEWER_DRAWER_STYLES,
  VIEWER_DELIVERY_STYLES,
  ARTIFACT_RESULT_STYLES,
  VIEWER_CONTEXT_MENU_STYLES
};
