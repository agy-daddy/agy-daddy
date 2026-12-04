'use strict';

const COMPOSER_STYLES = `
/* Agy-Daddy Composer Quick Capsule Bar, Perception Hint & Above-Send Icon Optimizer (auto-follows host --ag-* theme tokens) */

@keyframes agy-opt-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

#agy-quick-capsule-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  width: 100%;
  max-height: 36px;
  box-sizing: border-box;
  padding: 2px 2px 6px 2px;
  margin-top: 0;
  margin-bottom: 4px;
  border-top: none;
  background: transparent;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

#agy-quick-capsule-bar::-webkit-scrollbar {
  display: none;
}

#agy-quick-capsule-bar > button,
#agy-quick-capsule-bar > .agy-qcap-btn {
  flex-shrink: 0;
}

#agy-quick-capsule-bar button.agy-qcap-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px 0 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  background: var(--ag-accent-bg, rgba(161, 161, 170, 0.12));
  border: 1px solid var(--ag-accent-border, rgba(161, 161, 170, 0.24));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 2px rgba(0, 0, 0, 0.20);
  color: var(--ag-text-primary, #e4e4e7);
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-btn {
  background: var(--ag-accent-bg, rgba(10, 10, 12, 0.055));
  border-color: var(--ag-accent-border, rgba(10, 10, 12, 0.14));
  color: var(--ag-text-primary, #18181b);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 1px 2px rgba(10, 10, 12, 0.06);
}

#agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--ag-text-muted, #a1a1aa);
  opacity: 0.88;
  transition: color 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-icon svg {
  display: block;
}

#agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-label {
  display: inline-block;
  white-space: nowrap;
  line-height: 1;
}

#agy-quick-capsule-bar button.agy-qcap-btn:hover:not(:disabled) {
  background: var(--ag-accent-bg-hover, rgba(161, 161, 170, 0.20));
  border-color: var(--ag-accent-border-hover, rgba(161, 161, 170, 0.42));
  color: var(--ag-text-primary, #ffffff);
  transform: translateY(-0.5px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 2px 6px rgba(0, 0, 0, 0.26);
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-btn:hover:not(:disabled) {
  background: var(--ag-accent-bg-hover, rgba(10, 10, 12, 0.095));
  border-color: var(--ag-accent-border-hover, rgba(10, 10, 12, 0.24));
  color: var(--ag-text-primary, #0a0a0c);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.92), 0 2px 5px rgba(10, 10, 12, 0.09);
}

#agy-quick-capsule-bar button.agy-qcap-btn:hover:not(:disabled) .agy-qcap-icon {
  color: currentColor;
  opacity: 1;
}

#agy-quick-capsule-bar button.agy-qcap-btn:active:not(:disabled) {
  transform: translateY(1px) scale(0.975);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.28);
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-btn:active:not(:disabled) {
  box-shadow: inset 0 1px 2px rgba(10, 10, 12, 0.14);
}

#agy-quick-capsule-bar button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

#agy-quick-capsule-bar button:focus-visible,
#agy-next-step-ghost:focus-visible,
#agy-next-step-ghost button:focus-visible,
#agy-prompt-opt-wrap button:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: 2px;
}

#agy-quick-capsule-bar button.agy-qcap-btn[data-context-suggested="true"] {
  border-style: dashed;
  border-color: var(--ag-accent-border-hover, rgba(161, 161, 170, 0.42));
  background: var(--ag-bg-subcard, rgba(161, 161, 170, 0.10));
}

#agy-quick-capsule-bar button.agy-qcap-btn[data-risk="warn"] {
  border-color: rgba(245, 158, 11, 0.55);
  background: rgba(245, 158, 11, 0.14);
  color: var(--ag-ring-warn, #f59e0b);
}

#agy-quick-capsule-bar button.agy-qcap-btn[data-risk="danger"] {
  border-color: rgba(239, 68, 68, 0.65);
  background: rgba(239, 68, 68, 0.16);
  color: var(--ag-ring-danger, #ef4444);
}

#agy-quick-capsule-bar button.agy-qcap-btn[data-risk="warn"] .agy-qcap-icon,
#agy-quick-capsule-bar button.agy-qcap-btn[data-risk="danger"] .agy-qcap-icon {
  color: currentColor;
  opacity: 0.95;
}

#agy-qcap-toast {
  position: sticky;
  right: 0;
  z-index: 6;
  margin-left: auto;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  max-width: min(360px, 75%);
  height: 23px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11px;
  color: var(--ag-text-secondary, #52525b);
  background: var(--ag-bg-panel, var(--background, #18181b));
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  box-shadow: -8px 0 12px -4px var(--ag-bg-panel, var(--background, #18181b));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  box-sizing: border-box;
}

#agy-qcap-toast[data-tone="error"] {
  color: var(--ag-ring-danger, #ef4444);
  border-color: rgba(239, 68, 68, 0.55);
  background: var(--ag-bg-panel, var(--background, #18181b));
  background-image: linear-gradient(rgba(239, 68, 68, 0.14), rgba(239, 68, 68, 0.14));
  font-weight: 500;
}

#agy-qcap-toast[hidden] {
  display: none !important;
}

#agy-next-step-ghost {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  padding: 2px 2px 0 2px;
  margin: 0 0 6px 0;
  background: transparent;
  overflow: hidden;
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

#agy-next-step-ghost[hidden] {
  display: none !important;
}

#agy-next-step-ghost button {
  pointer-events: auto;
}

#agy-next-step-ghost .agy-ns-accept {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  max-width: 100%;
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  border: 1px dashed var(--ag-border-card, rgba(113, 113, 122, 0.36));
  background: var(--ag-bg-subcard, rgba(113, 113, 122, 0.10));
  color: var(--ag-text-secondary, #a1a1aa);
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

html[data-agy-theme="light"] #agy-next-step-ghost .agy-ns-accept {
  background: var(--ag-bg-subcard, rgba(10, 10, 12, 0.045));
  border-color: var(--ag-border-card, rgba(10, 10, 12, 0.22));
  color: var(--ag-text-secondary, #52525b);
}

#agy-next-step-ghost .agy-ns-accept:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.18));
  border-color: var(--ag-accent-border-hover, rgba(113, 113, 122, 0.54));
  color: var(--ag-text-primary, #f4f4f5);
}

html[data-agy-theme="light"] #agy-next-step-ghost .agy-ns-accept:hover {
  background: var(--ag-bg-control-hover, rgba(10, 10, 12, 0.085));
  border-color: var(--ag-accent-border-hover, rgba(10, 10, 12, 0.34));
  color: var(--ag-text-primary, #0a0a0c);
}

#agy-next-step-ghost .agy-ns-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.85;
}

#agy-next-step-ghost .agy-ns-prefix {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--ag-text-muted, #71717a);
  flex-shrink: 0;
}

#agy-next-step-ghost .agy-ns-text {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ag-text-primary, inherit);
}

#agy-next-step-ghost .agy-ns-kbd {
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.16));
  border: 1px solid var(--ag-border-subcard, rgba(113, 113, 122, 0.24));
  color: var(--ag-text-muted, #a1a1aa);
  flex-shrink: 0;
}

#agy-next-step-ghost .agy-ns-cycle {
  appearance: none;
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1;
  border: 1px solid var(--ag-border-subcard, rgba(113, 113, 122, 0.24));
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.08));
  color: var(--ag-text-muted, #a1a1aa);
  cursor: pointer;
  flex-shrink: 0;
  white-space: nowrap;
  box-sizing: border-box;
}

#agy-next-step-ghost .agy-ns-cycle:hover {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.16));
  color: var(--ag-text-primary, #f4f4f5);
}

html[data-agy-theme="light"] #agy-next-step-ghost .agy-ns-cycle:hover {
  background: var(--ag-bg-control-hover, rgba(10, 10, 12, 0.085));
  color: var(--ag-text-primary, #0a0a0c);
}

#agy-next-step-ghost .agy-ns-cycle[hidden] {
  display: none !important;
}

#agy-prompt-opt-wrap {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  width: 100%;
  box-sizing: border-box;
  padding: 2px 10px 4px 10px;
  margin: 0;
  flex-shrink: 0;
  pointer-events: none;
}

#agy-prompt-opt-wrap button {
  pointer-events: auto;
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.08));
  color: var(--ag-text-secondary, #a1a1aa);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 140ms cubic-bezier(0.22, 1, 0.36, 1), border-color 140ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms cubic-bezier(0.22, 1, 0.36, 1);
}

#agy-prompt-opt-wrap button:hover:not(:disabled) {
  background: var(--ag-bg-control-hover, rgba(113, 113, 122, 0.18));
  border-color: var(--ag-accent-border-hover, rgba(113, 113, 122, 0.45));
  color: var(--ag-text-primary, #ffffff);
}

#agy-prompt-opt-wrap button:disabled {
  opacity: 0.36;
  cursor: not-allowed;
  pointer-events: none;
}

#agy-prompt-opt-wrap button[data-loading="true"] {
  opacity: 0.92;
  color: var(--ag-text-primary, #e4e4e7);
  cursor: wait;
  pointer-events: none;
}

#agy-prompt-opt-wrap button[hidden],
#agy-prompt-opt-btn[hidden],
#agy-prompt-undo-btn[hidden],
#agy-prompt-opt-status[hidden],
#agy-composer-float-toast[hidden] {
  display: none !important;
}

#agy-prompt-opt-btn[data-error="true"] {
  border-color: rgba(239, 68, 68, 0.6);
  color: var(--ag-ring-danger, #ef4444);
}

#agy-prompt-opt-status {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: min(400px, calc(100% - 44px));
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ag-text-secondary, #a1a1aa);
  background: var(--ag-bg-panel, var(--background, #18181b));
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.28));
  cursor: pointer;
  box-sizing: border-box;
}

#agy-prompt-opt-status[data-tone="error"] {
  color: var(--ag-ring-danger, #ef4444);
  border-color: rgba(239, 68, 68, 0.55);
  background: var(--ag-bg-panel, var(--background, #18181b));
  background-image: linear-gradient(rgba(239, 68, 68, 0.14), rgba(239, 68, 68, 0.14));
  font-weight: 500;
}

#agy-composer-float-toast {
  display: inline-flex;
  align-items: center;
  max-width: min(420px, calc(100% - 16px));
  height: 26px;
  padding: 0 10px;
  margin: 0 0 4px auto;
  border-radius: 999px;
  font-size: 11.5px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ag-text-secondary, #a1a1aa);
  background: var(--ag-bg-panel, var(--background, #18181b));
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.28));
  cursor: pointer;
  box-sizing: border-box;
}

#agy-composer-float-toast[data-tone="error"] {
  color: var(--ag-ring-danger, #ef4444);
  border-color: rgba(239, 68, 68, 0.55);
  background: var(--ag-bg-panel, var(--background, #18181b));
  background-image: linear-gradient(rgba(239, 68, 68, 0.14), rgba(239, 68, 68, 0.14));
  font-weight: 500;
}

#agy-prompt-opt-wrap svg {
  display: block;
  flex-shrink: 0;
}

.agy-opt-spin {
  display: block;
  width: 14px;
  height: 14px;
  transform-origin: center;
  animation: agy-opt-spin 0.75s linear infinite;
  will-change: transform;
  flex-shrink: 0;
}

@media (max-width: 768px), (pointer: coarse) {
  .surface-composer,
  [data-testid="agent-input-box"] {
    margin-bottom: max(14px, env(safe-area-inset-bottom, 0px)) !important;
  }
}

#agy-secret-guard-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.56);
  backdrop-filter: blur(2px);
  padding: 16px;
}

.agy-secret-guard-dialog {
  width: min(460px, 92vw);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 12px;
  border: 1px solid rgba(239, 68, 68, 0.45);
  background: var(--ag-bg-panel, var(--background, #18181b));
  color: var(--ag-text-main, var(--foreground, #f4f4f5));
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.45);
  font-family: inherit;
  font-size: 13px;
}

.agy-secret-guard-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 14px;
  color: var(--ag-ring-danger, #ef4444);
}

.agy-secret-guard-subtitle {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ag-text-muted, var(--muted-foreground, #a1a1aa));
}

.agy-secret-guard-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}

.agy-secret-guard-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(239, 68, 68, 0.08);
  font-size: 12px;
}

.agy-secret-guard-item-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.agy-secret-guard-rule {
  font-weight: 600;
  color: var(--ag-text-main, var(--foreground, #f4f4f5));
}

.agy-secret-guard-pos {
  font-size: 11px;
  color: var(--ag-text-muted, var(--muted-foreground, #a1a1aa));
}

.agy-secret-guard-preview {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.28);
  color: #fca5a5;
  white-space: nowrap;
  flex-shrink: 0;
}

.agy-secret-guard-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.agy-secret-guard-btn {
  appearance: none;
  border-radius: 7px;
  padding: 6px 11px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--ag-text-main, var(--foreground, #f4f4f5));
  transition: background 0.12s ease, border-color 0.12s ease;
}

.agy-secret-guard-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}

.agy-secret-guard-btn[data-variant="primary"] {
  background: #2563eb;
  border-color: #3b82f6;
  color: #ffffff;
}

.agy-secret-guard-btn[data-variant="primary"]:hover {
  background: #1d4ed8;
}

.agy-secret-guard-btn[data-variant="danger"] {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.agy-secret-guard-btn[data-variant="danger"]:hover {
  background: rgba(239, 68, 68, 0.16);
}

html[data-agy-theme="light"] #agy-secret-guard-backdrop {
  background: rgba(15, 23, 42, 0.36);
}

html[data-agy-theme="light"] .agy-secret-guard-dialog {
  background: #ffffff;
  color: #18181b;
  border-color: rgba(220, 38, 38, 0.35);
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.18);
}

html[data-agy-theme="light"] .agy-secret-guard-header {
  color: #dc2626;
}

html[data-agy-theme="light"] .agy-secret-guard-subtitle,
html[data-agy-theme="light"] .agy-secret-guard-pos {
  color: #52525b;
}

html[data-agy-theme="light"] .agy-secret-guard-item {
  border-color: rgba(220, 38, 38, 0.18);
  background: rgba(239, 68, 68, 0.06);
}

html[data-agy-theme="light"] .agy-secret-guard-rule {
  color: #18181b;
}

html[data-agy-theme="light"] .agy-secret-guard-preview {
  background: rgba(220, 38, 38, 0.1);
  color: #b91c1c;
}

html[data-agy-theme="light"] .agy-secret-guard-btn {
  border-color: rgba(15, 23, 42, 0.16);
  background: rgba(15, 23, 42, 0.04);
  color: #18181b;
}

html[data-agy-theme="light"] .agy-secret-guard-btn:hover {
  background: rgba(15, 23, 42, 0.09);
}

html[data-agy-theme="light"] .agy-secret-guard-btn[data-variant="primary"] {
  background: #2563eb;
  border-color: #2563eb;
  color: #ffffff;
}

html[data-agy-theme="light"] .agy-secret-guard-btn[data-variant="danger"] {
  border-color: rgba(220, 38, 38, 0.45);
  color: #b91c1c;
}

html[data-agy-theme="light"] .agy-secret-guard-btn[data-variant="danger"]:hover {
  background: rgba(220, 38, 38, 0.1);
}
`.trim();

module.exports = {
  COMPOSER_STYLES
};
