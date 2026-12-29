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

.agy-lc-repobar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.16));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.04));
  flex-shrink: 0;
  min-width: 0;
}

.agy-lc-repo-select {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  min-block-size: 26px;
  padding: 3px 8px;
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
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
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.14));
}

.agy-lc-card-step-btns {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.agy-lc-move-trigger {
  font-size: 11px;
  padding: 3px 8px;
}

.agy-lc-move-menu {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--ag-border-card, rgba(161, 161, 170, 0.22));
}

.agy-lc-move-option {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
}

.agy-lc-lane-tabs {
  display: none;
  gap: 6px;
  margin-bottom: 8px;
}

.agy-lc-lane-tab {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-block-size: 36px;
  min-inline-size: 0;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.22));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.08));
  color: var(--ag-text-secondary, #a1a1aa);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
}

.agy-lc-lane-tab[aria-selected="true"] {
  background: var(--ag-bg-card, #18181b);
  border-color: var(--ag-effective-accent, #2563eb);
  color: var(--ag-text-primary, #f4f4f5);
  font-weight: 600;
}

.agy-lc-lane-tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

/* Gantt Timeline View */
.agy-lc-gantt-zoom {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 7px;
  background: var(--ag-bg-card, rgba(161, 161, 170, 0.08));
  border: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.22));
}

.agy-lc-gantt-zoom-btn {
  min-block-size: 22px;
  padding: 2px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ag-text-secondary, #a1a1aa);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.agy-lc-gantt-zoom-btn[aria-pressed="true"] {
  background: var(--ag-primary-bg, var(--ag-effective-accent, #2563eb));
  color: var(--ag-primary-fg, #ffffff);
}

.agy-lc-gantt-filter {
  width: auto;
  min-width: 108px;
  max-width: 150px;
  font-size: 11px;
  padding: 2px 6px;
}

.agy-lc-gantt-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}

.agy-lc-gantt-scroll {
  --agy-gantt-col-w: 205px;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  position: relative;
}

@container lifecycle-drawer (max-width: 560px) {
  .agy-lc-gantt-scroll {
    --agy-gantt-col-w: 142px;
  }
}

.agy-lc-gantt-canvas {
  display: inline-flex;
  flex-direction: column;
  min-width: 100%;
}

.agy-lc-gantt-header-row {
  display: flex;
  position: sticky;
  top: 0;
  z-index: 6;
  height: 36px;
  background: var(--ag-bg-panel, #141418);
  border-bottom: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.24));
}

.agy-lc-gantt-corner {
  position: sticky;
  left: 0;
  z-index: 7;
  flex: 0 0 var(--agy-gantt-col-w);
  width: var(--agy-gantt-col-w);
  display: flex;
  align-items: center;
  padding: 0 10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--ag-text-secondary, #a1a1aa);
  background: var(--ag-bg-panel, #141418);
  border-right: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.24));
}

.agy-lc-gantt-axis {
  position: relative;
  flex: 0 0 auto;
  height: 36px;
  overflow: hidden;
}

.agy-lc-gantt-tick-label {
  position: absolute;
  bottom: 4px;
  transform: translateX(4px);
  font-size: 10px;
  color: var(--ag-text-muted, #8e8e98);
  white-space: nowrap;
  pointer-events: none;
}

.agy-lc-gantt-now-badge {
  position: absolute;
  top: 3px;
  transform: translateX(-50%);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 600;
  background: var(--ag-effective-accent, #2563eb);
  color: #ffffff;
  white-space: nowrap;
  z-index: 2;
}

.agy-lc-gantt-milestone-badge {
  position: absolute;
  top: 2px;
  transform: translateX(-50%);
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 600;
  background: rgba(245, 158, 11, 0.16);
  border: 1px solid rgba(245, 158, 11, 0.55);
  color: var(--ag-text-warn, var(--ag-ring-warn, #d97706));
  white-space: nowrap;
  z-index: 2;
}

.agy-lc-gantt-milestone-badge.is-staggered {
  top: 17px;
}

.agy-lc-gantt-rows {
  position: relative;
  display: flex;
  flex-direction: column;
}

.agy-lc-gantt-overlay {
  position: absolute;
  top: 0;
  left: var(--agy-gantt-col-w);
  pointer-events: none;
  z-index: 1;
}

.agy-lc-gantt-grid-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--ag-border-card, rgba(161, 161, 170, 0.12));
}

.agy-lc-gantt-now-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--ag-effective-accent, #2563eb);
  opacity: 0.78;
}

.agy-lc-gantt-milestone-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 2px dashed var(--ag-text-warn, var(--ag-ring-warn, #d97706));
  opacity: 0.85;
}

.agy-lc-gantt-deps-svg {
  position: absolute;
  top: 0;
  left: 0;
  color: var(--ag-text-muted, #8e8e98);
  opacity: 0.72;
}

.agy-lc-gantt-dep-path {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}

.agy-lc-gantt-row {
  display: flex;
  align-items: center;
  height: 44px;
  border-bottom: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.14));
}

.agy-lc-gantt-row.is-selected .agy-lc-gantt-task-cell {
  background: var(--ag-bg-subcard, rgba(37, 99, 235, 0.12));
}

.agy-lc-gantt-task-cell {
  position: sticky;
  left: 0;
  z-index: 4;
  flex: 0 0 var(--agy-gantt-col-w);
  width: var(--agy-gantt-col-w);
  height: 43px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  padding: 4px 8px;
  border: 0;
  border-right: 1px solid var(--ag-border-card, rgba(161, 161, 170, 0.22));
  background: var(--ag-bg-panel, #141418);
  color: var(--ag-text-primary, #f4f4f5);
  text-align: left;
  cursor: pointer;
  min-width: 0;
}

.agy-lc-gantt-task-cell:hover {
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.12));
}

.agy-lc-gantt-task-title {
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.agy-lc-gantt-task-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}

.agy-lc-gantt-stage-tag {
  font-size: 9.5px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(161, 161, 170, 0.14);
  color: var(--ag-text-secondary, #a1a1aa);
  white-space: nowrap;
}

.agy-lc-gantt-stage-tag.stage-work {
  background: rgba(37, 99, 235, 0.16);
  color: var(--ag-effective-accent, #3b82f6);
}

.agy-lc-gantt-stage-tag.stage-review {
  background: rgba(245, 158, 11, 0.16);
  color: var(--ag-text-warn, var(--ag-ring-warn, #d97706));
}

.agy-lc-gantt-stage-tag.stage-ship,
.agy-lc-gantt-stage-tag.stage-done {
  background: rgba(34, 197, 94, 0.16);
  color: var(--ag-text-success, #4ade80);
}

.agy-lc-gantt-dep-chip {
  font-size: 9.5px;
  color: var(--ag-text-warn, var(--ag-ring-warn, #d97706));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.agy-lc-gantt-track {
  position: relative;
  flex: 0 0 auto;
  height: 44px;
  z-index: 2;
}

.agy-lc-gantt-bar {
  position: absolute;
  top: 9px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid rgba(161, 161, 170, 0.45);
  background: rgba(161, 161, 170, 0.22);
  color: var(--ag-text-primary, #f4f4f5);
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  overflow: hidden;
  white-space: nowrap;
  transition: filter 120ms ease, transform 120ms ease;
}

.agy-lc-gantt-bar:hover {
  filter: brightness(1.12);
}

.agy-lc-gantt-bar.stage-work {
  border-color: rgba(37, 99, 235, 0.72);
  background: rgba(37, 99, 235, 0.28);
}

.agy-lc-gantt-bar.stage-review {
  border-color: rgba(245, 158, 11, 0.72);
  background: rgba(245, 158, 11, 0.26);
}

.agy-lc-gantt-bar.stage-ship {
  border-color: rgba(14, 165, 233, 0.72);
  background: rgba(14, 165, 233, 0.24);
}

.agy-lc-gantt-bar.stage-done {
  border-color: rgba(34, 197, 94, 0.7);
  background: rgba(34, 197, 94, 0.22);
}

.agy-lc-gantt-bar-lead {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: rgba(161, 161, 170, 0.22);
  pointer-events: none;
}

.agy-lc-gantt-bar-label {
  position: relative;
  z-index: 1;
}

.agy-lc-gantt-bar-badges {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: auto;
}

.agy-lc-gantt-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}

.agy-lc-gantt-dot.is-running {
  background: var(--ag-text-success, #22c55e);
}

.agy-lc-gantt-dot.is-approval {
  background: var(--ag-text-warn, #f59e0b);
}

.agy-lc-gantt-dot.is-ci-failed {
  background: var(--ag-text-danger, #ef4444);
}

@media (prefers-reduced-motion: reduce) {
  .agy-lc-btn,
  .agy-lc-lane,
  .agy-lc-card,
  .agy-lc-gantt-bar {
    transition: none !important;
  }
}

/* Snug compact & short viewport adaptation (<= 600px width / <= 560px height) */
.agy-lc-root[data-compact="true"] [data-action="toggle-expand"],
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root [data-action="toggle-expand"] {
  display: none;
}

.agy-lc-root[data-compact="true"] .agy-lc-header,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-header {
  gap: 6px;
  padding: 8px 10px;
}

.agy-lc-root[data-compact="true"] .agy-lc-tabs,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-tabs {
  flex: 1 1 auto;
  min-width: 0;
}

.agy-lc-root[data-compact="true"] .agy-lc-tab,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-tab {
  flex: 1 1 0;
  min-block-size: 36px;
  padding: 6px 8px;
}

.agy-lc-root[data-compact="true"] .agy-lc-btn,
.agy-lc-root[data-compact="true"] .agy-lc-select,
.agy-lc-root[data-compact="true"] .agy-lc-gantt-zoom-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-select,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-gantt-zoom-btn {
  min-block-size: 36px;
}

.agy-lc-root[data-compact="true"] .agy-lc-btn-icon,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-btn-icon {
  min-inline-size: 36px;
}

.agy-lc-root[data-compact="true"] .agy-lc-body,
.agy-lc-root[data-short="true"] .agy-lc-body,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-body,
:host-context(html[data-agy-short-viewport="true"]) .agy-lc-root .agy-lc-body {
  padding-bottom: calc(12px + var(--ag-safe-bottom, 36px));
}

.agy-lc-root[data-compact="true"] .agy-lc-gantt-body,
.agy-lc-root[data-short="true"] .agy-lc-gantt-body,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-gantt-body,
:host-context(html[data-agy-short-viewport="true"]) .agy-lc-root .agy-lc-gantt-body {
  padding-bottom: 0;
}

.agy-lc-root[data-compact="true"] .agy-lc-gantt-scroll,
.agy-lc-root[data-short="true"] .agy-lc-gantt-scroll,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-gantt-scroll,
:host-context(html[data-agy-short-viewport="true"]) .agy-lc-root .agy-lc-gantt-scroll {
  --agy-gantt-col-w: 126px;
  padding-bottom: var(--ag-safe-bottom, 36px);
}

.agy-lc-root[data-compact="true"] .agy-lc-lane-tabs,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-lane-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.agy-lc-root[data-compact="true"] .agy-lc-board,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-board {
  grid-template-columns: minmax(0, 1fr);
}

.agy-lc-root[data-compact="true"] .agy-lc-lane:not(.is-active-lane),
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-lane:not(.is-active-lane) {
  display: none;
}

.agy-lc-root[data-compact="true"] .agy-lc-drag-handle,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-drag-handle {
  display: none;
}

.agy-lc-root[data-compact="true"] .agy-lc-stepper,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-stepper {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.agy-lc-root[data-compact="true"] .agy-lc-action-row .agy-lc-btn,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-action-row .agy-lc-btn {
  flex: 1 1 auto;
}

.agy-lc-root[data-compact="true"] .agy-lc-gantt-bar,
:host-context(html[data-agy-compact-viewport="true"]) .agy-lc-root .agy-lc-gantt-bar {
  touch-action: manipulation;
}
`;

module.exports = {
  LIFECYCLE_UI_STYLES
};
