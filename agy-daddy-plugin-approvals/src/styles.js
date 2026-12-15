'use strict';

/**
 * Isolated Shadow DOM stylesheets for @agy-daddy/plugin-approvals.
 * Strictly compliant with light/dark theme tokens, tabular numbers,
 * reduced-motion, overscroll containment, and viewport geometry invariants.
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

const BASE_HOST_VARS = `
:host {
  color-scheme: light dark;
  font-family: var(--ag-font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif);
  font-size: 13px;
  line-height: 1.45;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  -webkit-app-region: no-drag;
  box-sizing: border-box;
}
*, *::before, *::after {
  box-sizing: border-box;
}
.agy-a-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.agy-a-tabular {
  font-variant-numeric: tabular-nums;
}
button,
input,
summary,
[role="button"],
[role="tab"] {
  -webkit-app-region: no-drag;
}
button:focus-visible,
input:focus-visible,
summary:focus-visible,
[tabindex]:focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #7c3aed));
  outline-offset: 2px;
}
`;

const SHARED_CONTROLS_CSS = `
.agy-a-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  background: transparent;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 12px;
  cursor: pointer;
}
.agy-a-close-btn:hover {
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.05), rgba(161, 161, 170, 0.12)));
}
.agy-a-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}
.agy-a-badge[data-tone="critical"] {
  background: light-dark(rgba(220, 38, 38, 0.12), rgba(248, 113, 113, 0.18));
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
  border: 1px solid light-dark(rgba(220, 38, 38, 0.25), rgba(248, 113, 113, 0.3));
}
.agy-a-badge[data-tone="high"] {
  background: light-dark(rgba(217, 119, 6, 0.12), rgba(251, 191, 36, 0.16));
  color: var(--ag-ring-warn, light-dark(#b45309, #fbbf24));
  border: 1px solid light-dark(rgba(217, 119, 6, 0.26), rgba(251, 191, 36, 0.28));
}
.agy-a-badge[data-tone="success"] {
  background: light-dark(rgba(21, 128, 61, 0.12), rgba(74, 222, 128, 0.16));
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
  border: 1px solid light-dark(rgba(21, 128, 61, 0.26), rgba(74, 222, 128, 0.28));
}
.agy-a-badge[data-tone="neutral"] {
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.06), rgba(161, 161, 170, 0.12)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.2)));
}
.agy-a-inline-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.agy-a-btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.04), rgba(161, 161, 170, 0.1)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.agy-a-btn-secondary:hover {
  background: light-dark(rgba(15, 23, 42, 0.08), rgba(161, 161, 170, 0.18));
}
.agy-a-btn-approve {
  height: 32px;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: light-dark(#18181b, #f4f4f5);
  color: light-dark(#ffffff, #18181b);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.agy-a-btn-approve[data-danger="true"] {
  background: #dc2626;
  color: #ffffff;
}
.agy-a-btn-approve:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
`;

const MODAL_STYLES = `
${BASE_HOST_VARS}
${SHARED_CONTROLS_CSS}
:host {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  pointer-events: auto;
  -webkit-app-region: no-drag;
}
.agy-a-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: light-dark(rgba(15, 23, 42, 0.42), rgba(0, 0, 0, 0.62));
  backdrop-filter: blur(2px);
  -webkit-app-region: no-drag;
}
.agy-a-dialog {
  width: min(540px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #111114));
  box-shadow: 0 20px 48px light-dark(rgba(15, 23, 42, 0.18), rgba(0, 0, 0, 0.55));
}
.agy-a-dialog[data-extreme="true"] {
  border-color: light-dark(rgba(220, 38, 38, 0.45), rgba(248, 113, 113, 0.45));
}
.agy-a-modal-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.10), rgba(161, 161, 170, 0.16)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
}
.agy-a-queue-nav {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.agy-a-queue-pos {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  padding: 0 4px;
}
.agy-a-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.22)));
  background: transparent;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.agy-a-nav-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.agy-a-nav-btn:not(:disabled):hover {
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.05), rgba(161, 161, 170, 0.12)));
}
.agy-a-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.agy-a-modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.agy-a-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.agy-a-meta-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}
.agy-a-chip {
  display: inline-flex;
  align-items: center;
  max-width: 240px;
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.05), rgba(161, 161, 170, 0.1)));
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-a-countdown {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  flex-shrink: 0;
}
.agy-a-countdown[data-urgent="true"] {
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-a-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  line-height: 1.35;
  word-break: break-word;
}
.agy-a-summary {
  margin: 0;
  font-size: 12px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  word-break: break-word;
}
.agy-a-kv-card {
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.2)));
  border-radius: 10px;
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  padding: 10px 12px;
  display: grid;
  grid-template-columns: minmax(96px, auto) minmax(0, 1fr);
  gap: 8px 12px;
  align-items: baseline;
}
.agy-a-kv-label {
  font-size: 12px;
  color: var(--ag-text-muted, light-dark(#64748b, #8e8e98));
  white-space: nowrap;
}
.agy-a-kv-value {
  font-size: 12px;
  font-weight: 500;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  min-width: 0;
  word-break: break-word;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.agy-a-details {
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.10), rgba(161, 161, 170, 0.16)));
  border-radius: 8px;
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.025), rgba(161, 161, 170, 0.06)));
}
.agy-a-details > summary {
  padding: 7px 10px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  cursor: pointer;
  user-select: none;
}
.agy-a-payload-pre {
  margin: 0;
  padding: 8px 10px;
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.08), rgba(161, 161, 170, 0.12)));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.45;
  max-height: 150px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--ag-text-primary, light-dark(#0f172a, #e4e4e7));
}
.agy-a-confirm-box {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid light-dark(rgba(220, 38, 38, 0.3), rgba(248, 113, 113, 0.34));
  background: light-dark(rgba(220, 38, 38, 0.06), rgba(248, 113, 113, 0.1));
  cursor: pointer;
}
.agy-a-confirm-box input[type="checkbox"] {
  margin: 2px 0 0 0;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  accent-color: #dc2626;
  cursor: pointer;
}
.agy-a-confirm-text {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-danger, light-dark(#b91c1c, #fca5a5));
  line-height: 1.4;
}
.agy-a-reason-input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-input, light-dark(#ffffff, rgba(255, 255, 255, 0.06)));
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-size: 12px;
}
.agy-a-resolved-banner {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-card, light-dark(#f1f5f9, #27272a));
  font-size: 13px;
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
}
.agy-a-resolved-banner[data-status="approved"] {
  border-color: light-dark(rgba(21, 128, 61, 0.35), rgba(74, 222, 128, 0.35));
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
}
.agy-a-resolved-banner[data-status="rejected"],
.agy-a-resolved-banner[data-status="expired"] {
  border-color: light-dark(rgba(220, 38, 38, 0.35), rgba(248, 113, 113, 0.35));
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
}
.agy-a-modal-foot {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.10), rgba(161, 161, 170, 0.16)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
}
.agy-a-btn-reject {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.18), rgba(161, 161, 170, 0.28)));
  background: transparent;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.agy-a-btn-reject:hover:not(:disabled) {
  background: var(--ag-bg-subcard, light-dark(rgba(15, 23, 42, 0.06), rgba(161, 161, 170, 0.14)));
}
.agy-a-btn-reject:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
@media (max-width: 600px), (max-height: 560px) {
  .agy-a-backdrop {
    padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
  }
  .agy-a-dialog {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  }
  .agy-a-modal-head {
    padding: 10px 12px;
    gap: 8px;
    flex-wrap: wrap;
  }
  .agy-a-modal-body {
    padding: 12px;
  }
  .agy-a-modal-foot {
    padding: 10px 12px;
    gap: 10px;
    flex-wrap: wrap;
  }
  .agy-a-close-btn,
  .agy-a-nav-btn,
  .agy-a-btn-secondary {
    min-height: 32px;
    height: auto;
    padding: 4px 10px;
  }
  .agy-a-btn-approve,
  .agy-a-btn-reject {
    min-height: 36px;
    height: auto;
    padding: 8px 16px;
    flex: 1 1 120px;
  }
  .agy-a-reason-input {
    min-height: 36px;
    font-size: 13px;
  }
}
@media (max-width: 600px) {
  .agy-a-kv-card {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
:host([data-agy-compact-viewport="true"]) .agy-a-backdrop,
:host([data-agy-short-viewport="true"]) .agy-a-backdrop,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-backdrop,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-backdrop {
  padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
}
:host([data-agy-compact-viewport="true"]) .agy-a-dialog,
:host([data-agy-short-viewport="true"]) .agy-a-dialog,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-dialog,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-dialog {
  width: calc(100vw - 16px);
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
}
:host([data-agy-compact-viewport="true"]) .agy-a-modal-head,
:host([data-agy-short-viewport="true"]) .agy-a-modal-head,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-modal-head,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-modal-head {
  padding: 10px 12px;
  gap: 8px;
  flex-wrap: wrap;
}
:host([data-agy-compact-viewport="true"]) .agy-a-modal-body,
:host([data-agy-short-viewport="true"]) .agy-a-modal-body,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-modal-body,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-modal-body {
  padding: 12px;
}
:host([data-agy-compact-viewport="true"]) .agy-a-modal-foot,
:host([data-agy-short-viewport="true"]) .agy-a-modal-foot,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-modal-foot,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-modal-foot {
  padding: 10px 12px;
  gap: 10px;
  flex-wrap: wrap;
}
:host([data-agy-compact-viewport="true"]) .agy-a-close-btn,
:host([data-agy-short-viewport="true"]) .agy-a-close-btn,
:host([data-agy-compact-viewport="true"]) .agy-a-nav-btn,
:host([data-agy-short-viewport="true"]) .agy-a-nav-btn,
:host([data-agy-compact-viewport="true"]) .agy-a-btn-secondary,
:host([data-agy-short-viewport="true"]) .agy-a-btn-secondary,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-close-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-close-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-nav-btn,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-nav-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-btn-secondary,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-btn-secondary {
  min-height: 32px;
  height: auto;
  padding: 4px 10px;
}
:host([data-agy-compact-viewport="true"]) .agy-a-btn-approve,
:host([data-agy-short-viewport="true"]) .agy-a-btn-approve,
:host([data-agy-compact-viewport="true"]) .agy-a-btn-reject,
:host([data-agy-short-viewport="true"]) .agy-a-btn-reject,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-btn-approve,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-btn-approve,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-btn-reject,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-btn-reject {
  min-height: 36px;
  height: auto;
  padding: 8px 16px;
  flex: 1 1 120px;
}
:host([data-agy-compact-viewport="true"]) .agy-a-kv-card,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-kv-card {
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
${REDUCED_MOTION_CSS}
`;

const MINIBAR_STYLES = `
${BASE_HOST_VARS}
:host {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483001;
  pointer-events: auto;
  -webkit-app-region: no-drag;
}
.agy-a-minibar {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: min(560px, calc(100vw - 40px));
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.26)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #18181b));
  box-shadow: 0 12px 32px light-dark(rgba(15, 23, 42, 0.18), rgba(0, 0, 0, 0.55));
  -webkit-app-region: no-drag;
}
.agy-a-minibar-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 auto;
}
.agy-a-minibar-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-a-minibar-sub {
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  display: flex;
  align-items: center;
  gap: 8px;
}
.agy-a-minibar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.agy-a-mini-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: transparent;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.agy-a-mini-btn[data-variant="approve"] {
  background: light-dark(#18181b, #f4f4f5);
  color: light-dark(#ffffff, #18181b);
  border-color: transparent;
}
.agy-a-mini-btn[data-variant="approve"][data-danger="true"] {
  background: #dc2626;
  color: #ffffff;
}
.agy-a-mini-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
@media (max-width: 600px), (max-height: 560px) {
  :host {
    left: 8px;
    right: 8px;
    bottom: max(40px, calc(8px + var(--ag-safe-bottom, 36px)));
  }
  .agy-a-minibar {
    width: 100%;
    max-width: calc(100vw - 16px);
    flex-wrap: wrap;
    gap: 8px;
  }
  .agy-a-mini-btn {
    min-height: 32px;
    height: auto;
  }
}
:host([data-agy-compact-viewport="true"]),
:host([data-agy-short-viewport="true"]) {
  left: 8px;
  right: 8px;
  bottom: max(40px, calc(8px + var(--ag-safe-bottom, 36px)));
}
:host([data-agy-compact-viewport="true"]) .agy-a-minibar,
:host([data-agy-short-viewport="true"]) .agy-a-minibar {
  width: 100%;
  max-width: calc(100vw - 16px);
  flex-wrap: wrap;
  gap: 8px;
}
:host([data-agy-compact-viewport="true"]) .agy-a-mini-btn,
:host([data-agy-short-viewport="true"]) .agy-a-mini-btn {
  min-height: 32px;
  height: auto;
}
${REDUCED_MOTION_CSS}
`;

const DRAWER_STYLES = `
${BASE_HOST_VARS}
${SHARED_CONTROLS_CSS}
:host {
  position: fixed;
  inset: 0;
  z-index: 2147482900;
  pointer-events: auto;
  -webkit-app-region: no-drag;
}
.agy-a-drawer-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  justify-content: flex-end;
  background: light-dark(rgba(15, 23, 42, 0.24), rgba(0, 0, 0, 0.42));
  -webkit-app-region: no-drag;
}
.agy-a-drawer {
  width: min(440px, 100vw);
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-left: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #111114));
  box-shadow: -12px 0 36px light-dark(rgba(15, 23, 42, 0.14), rgba(0, 0, 0, 0.5));
  -webkit-app-region: no-drag;
}
.agy-a-drawer-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.10), rgba(161, 161, 170, 0.16)));
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  -webkit-app-region: no-drag;
}
.agy-a-drawer-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.agy-a-tabs {
  flex-shrink: 0;
  display: flex;
  gap: 4px;
  padding: 8px 16px 0 16px;
  border-bottom: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.10), rgba(161, 161, 170, 0.16)));
}
.agy-a-tab {
  padding: 6px 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.agy-a-tab[aria-selected="true"] {
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  border-bottom-color: var(--ag-effective-accent, #7c3aed);
  font-weight: 600;
}
.agy-a-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.agy-a-list-item {
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.12), rgba(161, 161, 170, 0.2)));
  border-radius: 10px;
  background: var(--ag-bg-card, light-dark(#f8fafc, #18181b));
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.agy-a-list-item-btn {
  width: 100%;
  text-align: left;
  cursor: pointer;
  color: inherit;
}
.agy-a-list-item-btn:hover {
  border-color: var(--ag-effective-accent, #7c3aed);
}
.agy-a-list-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.agy-a-list-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agy-a-list-meta {
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.agy-a-sec-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ag-text-muted, light-dark(#64748b, #8e8e98));
  margin-top: 4px;
}
.agy-a-empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 12px;
  color: var(--ag-text-muted, light-dark(#64748b, #8e8e98));
}
.agy-a-error-box {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid light-dark(rgba(220, 38, 38, 0.35), rgba(248, 113, 113, 0.35));
  background: light-dark(rgba(220, 38, 38, 0.08), rgba(248, 113, 113, 0.12));
  color: var(--ag-text-danger, light-dark(#dc2626, #f87171));
  font-size: 12px;
}
.agy-a-success-box {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid light-dark(rgba(21, 128, 61, 0.35), rgba(74, 222, 128, 0.35));
  background: light-dark(rgba(21, 128, 61, 0.08), rgba(74, 222, 128, 0.12));
  color: var(--ag-text-success, light-dark(#15803d, #4ade80));
  font-size: 12px;
}
@media (max-width: 600px), (max-height: 560px) {
  .agy-a-drawer-backdrop {
    padding: 8px 8px var(--ag-safe-bottom, 36px) 8px;
    justify-content: center;
    align-items: stretch;
  }
  .agy-a-drawer {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    height: auto;
    max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
    border-radius: 12px;
    border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
  }
  .agy-a-drawer-head {
    padding: 10px 12px;
    flex-wrap: wrap;
  }
  .agy-a-tabs {
    padding: 6px 12px 0 12px;
    overflow-x: auto;
  }
  .agy-a-tab {
    min-height: 32px;
    white-space: nowrap;
  }
  .agy-a-drawer-body {
    padding: 10px 12px;
  }
  .agy-a-close-btn,
  .agy-a-btn-secondary {
    min-height: 32px;
    height: auto;
  }
  .agy-a-btn-approve,
  .agy-a-btn-reject {
    min-height: 36px;
    height: auto;
    padding: 8px 16px;
  }
}
:host([data-agy-compact-viewport="true"]) .agy-a-drawer-backdrop,
:host([data-agy-short-viewport="true"]) .agy-a-drawer-backdrop,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-drawer-backdrop,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-drawer-backdrop {
  padding: 8px 8px var(--ag-safe-bottom, 36px) 8px;
  justify-content: center;
  align-items: stretch;
}
:host([data-agy-compact-viewport="true"]) .agy-a-drawer,
:host([data-agy-short-viewport="true"]) .agy-a-drawer,
:host-context(html[data-agy-compact-viewport="true"]) .agy-a-drawer,
:host-context(html[data-agy-short-viewport="true"]) .agy-a-drawer {
  width: calc(100vw - 16px);
  max-width: calc(100vw - 16px);
  height: auto;
  max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  border-radius: 12px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.14), rgba(161, 161, 170, 0.24)));
}
:host([data-agy-compact-viewport="true"]) .agy-a-close-btn,
:host([data-agy-short-viewport="true"]) .agy-a-close-btn,
:host([data-agy-compact-viewport="true"]) .agy-a-btn-secondary,
:host([data-agy-short-viewport="true"]) .agy-a-btn-secondary,
:host([data-agy-compact-viewport="true"]) .agy-a-tab,
:host([data-agy-short-viewport="true"]) .agy-a-tab {
  min-height: 32px;
  height: auto;
}
:host([data-agy-compact-viewport="true"]) .agy-a-btn-approve,
:host([data-agy-short-viewport="true"]) .agy-a-btn-approve,
:host([data-agy-compact-viewport="true"]) .agy-a-btn-reject,
:host([data-agy-short-viewport="true"]) .agy-a-btn-reject {
  min-height: 36px;
  height: auto;
  padding: 8px 16px;
}
${REDUCED_MOTION_CSS}
`;

const TOAST_STYLES = `
${BASE_HOST_VARS}
:host {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 2147483002;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
  -webkit-app-region: no-drag;
}
.agy-a-toast {
  pointer-events: auto;
  -webkit-app-region: no-drag;
  min-width: 240px;
  max-width: 360px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, light-dark(rgba(15, 23, 42, 0.16), rgba(161, 161, 170, 0.24)));
  background: var(--ag-bg-panel, light-dark(#ffffff, #18181b));
  box-shadow: 0 10px 28px light-dark(rgba(15, 23, 42, 0.16), rgba(0, 0, 0, 0.5));
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.agy-a-toast-clickable {
  cursor: pointer;
}
.agy-a-toast-clickable:hover {
  border-color: var(--ag-effective-accent, #7c3aed);
}
.agy-a-toast-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ag-text-primary, light-dark(#0f172a, #f4f4f5));
}
.agy-a-toast-sub {
  font-size: 11px;
  color: var(--ag-text-secondary, light-dark(#475569, #a1a1aa));
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
@media (max-width: 600px), (max-height: 560px) {
  :host {
    left: 8px;
    right: 8px;
    bottom: max(40px, calc(8px + var(--ag-safe-bottom, 36px)));
    align-items: center;
  }
  .agy-a-toast {
    min-width: 0;
    width: min(360px, calc(100vw - 16px));
    max-width: calc(100vw - 16px);
    min-height: 40px;
  }
}
:host([data-agy-compact-viewport="true"]),
:host([data-agy-short-viewport="true"]) {
  left: 8px;
  right: 8px;
  bottom: max(40px, calc(8px + var(--ag-safe-bottom, 36px)));
  align-items: center;
}
:host([data-agy-compact-viewport="true"]) .agy-a-toast,
:host([data-agy-short-viewport="true"]) .agy-a-toast {
  min-width: 0;
  width: min(360px, calc(100vw - 16px));
  max-width: calc(100vw - 16px);
  min-height: 40px;
}
${REDUCED_MOTION_CSS}
`;

module.exports = {
  MODAL_STYLES,
  MINIBAR_STYLES,
  DRAWER_STYLES,
  TOAST_STYLES
};
