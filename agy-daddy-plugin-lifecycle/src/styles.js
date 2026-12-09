'use strict';

const LIFECYCLE_UI_STYLES = `
:host, .agy-lc-root {
  color-scheme: light dark;
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
}

.agy-lc-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ag-text-primary, #f4f4f5);
  background: transparent;
  container: lifecycle-drawer / inline-size;
  overflow: hidden;
}

.agy-lc-root *, .agy-lc-root *::before, .agy-lc-root *::after {
  box-sizing: border-box;
}

.agy-lc-root :is(button, select, input):focus-visible {
  outline: 2px solid var(--ag-focus-ring, var(--ag-effective-accent, #2563eb));
  outline-offset: 2px;
}

.agy-lc-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-block-size: 26px;
  min-inline-size: 26px;
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.24));
  background: var(--ag-bg-card, rgba(161, 161, 170, 0.08));
  color: var(--ag-text-primary, #f4f4f5);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

.agy-lc-btn:hover:not(:disabled) {
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.16));
}

.agy-lc-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-lc-btn-primary {
  background: var(--ag-primary-bg, var(--ag-effective-accent, #2563eb));
  border-color: var(--ag-primary-bg, var(--ag-effective-accent, #2563eb));
  color: var(--ag-primary-fg, #ffffff);
}

.agy-lc-btn-primary:hover:not(:disabled) {
  filter: brightness(1.08);
  background: var(--ag-primary-bg, var(--ag-effective-accent, #2563eb));
}

.agy-lc-btn-danger {
  color: var(--ag-text-danger, #f87171);
  border-color: rgba(239, 68, 68, 0.36);
}

.agy-lc-btn-icon {
  padding: 4px 7px;
  font-size: 12px;
}

.agy-lc-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.22));
  flex-shrink: 0;
}

.agy-lc-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.1));
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.2));
}

.agy-lc-tab {
  min-block-size: 24px;
  padding: 3px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ag-text-secondary, #a1a1aa);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.agy-lc-tab[aria-selected="true"] {
  background: var(--ag-bg-card, #18181b);
  color: var(--ag-text-primary, #f4f4f5);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16);
}

.agy-lc-tab:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.agy-lc-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.agy-lc-subbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.16));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.05));
  font-size: 11px;
  flex-shrink: 0;
}

.agy-lc-subbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.agy-lc-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.24));
  background: var(--ag-bg-card, rgba(161, 161, 170, 0.08));
  color: var(--ag-text-secondary, #a1a1aa);
  white-space: nowrap;
}

.agy-lc-pill-accent {
  border-color: var(--ag-effective-accent, #2563eb);
  color: var(--ag-effective-accent, #3b82f6);
}

.agy-lc-pill-success {
  border-color: rgba(34, 197, 94, 0.42);
  color: var(--ag-text-success, #4ade80);
}

.agy-lc-pill-warn {
  border-color: rgba(245, 158, 11, 0.45);
  color: var(--ag-text-warn, var(--ag-ring-warn, #d97706));
}

.agy-lc-pill-danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: var(--ag-text-danger, #f87171);
}

.agy-lc-banner {
  margin: 8px 10px 0;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 11.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.agy-lc-banner-error {
  background: rgba(239, 68, 68, 0.14);
  border: 1px solid rgba(239, 68, 68, 0.42);
  color: var(--ag-text-danger, #f87171);
}

.agy-lc-banner-info {
  background: rgba(37, 99, 235, 0.12);
  border: 1px solid rgba(37, 99, 235, 0.36);
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-lc-body {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 10px;
}

.agy-lc-board {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  align-items: start;
  min-height: 100%;
}

@container lifecycle-drawer (inline-size < 520px) {
  .agy-lc-board {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container lifecycle-drawer (inline-size < 320px) {
  .agy-lc-board {
    grid-template-columns: minmax(0, 1fr);
  }
}

.agy-lc-lane {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  min-height: 220px;
  padding: 7px;
  border-radius: 10px;
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.07));
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.18));
  transition: border-color 140ms ease, background-color 140ms ease;
}

.agy-lc-lane.is-drop-target {
  border-color: var(--ag-effective-accent, #2563eb);
  background: rgba(37, 99, 235, 0.09);
}

.agy-lc-lane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 2px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ag-text-secondary, #a1a1aa);
}

.agy-lc-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 8px;
  border-radius: 8px;
  background: var(--ag-bg-card, #18181b);
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.22));
  cursor: pointer;
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1), border-color 150ms ease;
}

.agy-lc-card:hover {
  border-color: var(--ag-effective-accent, #2563eb);
}

.agy-lc-card.is-selected {
  border-color: var(--ag-effective-accent, #2563eb);
  box-shadow: 0 0 0 1px var(--ag-effective-accent, #2563eb);
}

.agy-lc-card.is-dragging {
  opacity: 0.55;
  transform: scale(0.98);
}

.agy-lc-card.is-reverted {
  border-color: var(--ag-text-danger, #f87171);
}

.agy-lc-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.agy-lc-card-id {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--ag-text-muted, #8e8e98);
}

.agy-lc-card-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--ag-text-primary, #f4f4f5);
  overflow-wrap: break-word;
}

.agy-lc-card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.agy-lc-card-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding-top: 2px;
  border-top: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.14));
}

.agy-lc-drag-handle {
  cursor: grab;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  color: var(--ag-text-muted, #8e8e98);
  padding: 2px 4px;
  font-size: 11px;
}

.agy-lc-drag-handle:active {
  cursor: grabbing;
}

/* Single-task pipeline */
.agy-lc-pipeline {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.agy-lc-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 10px;
  background: var(--ag-bg-card, #18181b);
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.22));
}

.agy-lc-stepper {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.agy-lc-step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px 4px;
  border-radius: 7px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.18));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.06));
  font-size: 10.5px;
  color: var(--ag-text-muted, #8e8e98);
  text-align: center;
}

.agy-lc-step.is-done {
  border-color: rgba(34, 197, 94, 0.35);
  color: var(--ag-text-success, #4ade80);
}

.agy-lc-step.is-current {
  border-color: var(--ag-effective-accent, #2563eb);
  color: var(--ag-text-primary, #f4f4f5);
  font-weight: 600;
}

.agy-lc-kv {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 4px 8px;
  font-size: 11.5px;
}

.agy-lc-kv-k {
  color: var(--ag-text-muted, #8e8e98);
}

.agy-lc-kv-v {
  color: var(--ag-text-primary, #f4f4f5);
  overflow-wrap: anywhere;
}

.agy-lc-action-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.agy-lc-select {
  min-block-size: 26px;
  width: 100%;
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.24));
  background: var(--ag-bg-input, rgba(255, 255, 255, 0.06));
  color: var(--ag-text-primary, #f4f4f5);
  font-size: 12px;
}

.agy-lc-empty {
  padding: 20px 12px;
  text-align: center;
  color: var(--ag-text-muted, #8e8e98);
  font-size: 12px;
}

.agy-lc-wrapup {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 10px;
  background: rgba(34, 197, 94, 0.1);
  border: 1px solid rgba(34, 197, 94, 0.35);
}

.agy-lc-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  .agy-lc-btn,
  .agy-lc-lane,
  .agy-lc-card {
    transition: none !important;
  }
}
`;

module.exports = {
  LIFECYCLE_UI_STYLES
};
