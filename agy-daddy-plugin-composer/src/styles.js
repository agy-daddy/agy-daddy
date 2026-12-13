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
  position: relative;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  width: 100%;
  max-width: 100%;
  min-height: 24px;
  box-sizing: border-box;
  padding: 0 2px;
  margin-top: 0;
  margin-bottom: 5px;
  border-top: none;
  background: transparent;
  overflow: visible;
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

#agy-quick-capsule-bar > button,
#agy-quick-capsule-bar > .agy-qcap-btn {
  flex-shrink: 0;
}

#agy-quick-capsule-bar button.agy-qcap-btn,
#agy-quick-capsule-bar button.agy-ext-agent-trigger {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px 0 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  background: var(--ag-bg-control, rgba(161, 161, 170, 0.08));
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.16));
  box-shadow: none;
  color: var(--ag-text-secondary, #d4d4d8);
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
}

#agy-quick-capsule-bar button.agy-ext-agent-trigger:hover {
  border-color: var(--ag-custom-token-accent, #a78bfa);
  color: var(--ag-text-primary, #f4f4f5);
}

#agy-quick-capsule-bar button.agy-qcap-btn[data-overflow-hidden="true"],
#agy-quick-capsule-bar button.agy-qcap-btn[hidden] {
  display: none !important;
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-btn,
html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-ext-agent-trigger {
  background: var(--ag-bg-control, rgba(10, 10, 12, 0.035));
  border-color: var(--ag-border-subcard, rgba(10, 10, 12, 0.10));
  color: var(--ag-text-secondary, #3f3f46);
  box-shadow: none;
}

#agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 11px;
  height: 11px;
  flex-shrink: 0;
  color: var(--ag-text-muted, #a1a1aa);
  opacity: 0.78;
  transition: color 120ms ease, opacity 120ms ease;
}

#agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-icon svg {
  display: block;
  width: 11px;
  height: 11px;
}

#agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-label {
  display: inline-block;
  white-space: nowrap;
  line-height: 1;
}

#agy-quick-capsule-bar button.agy-qcap-btn:hover:not(:disabled) {
  background: var(--ag-bg-control-hover, rgba(161, 161, 170, 0.16));
  border-color: var(--ag-accent-border, rgba(161, 161, 170, 0.30));
  color: var(--ag-text-primary, #ffffff);
  box-shadow: none;
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-btn:hover:not(:disabled) {
  background: var(--ag-bg-control-hover, rgba(10, 10, 12, 0.075));
  border-color: var(--ag-accent-border, rgba(10, 10, 12, 0.18));
  color: var(--ag-text-primary, #0a0a0c);
  box-shadow: none;
}

#agy-quick-capsule-bar button.agy-qcap-btn:hover:not(:disabled) .agy-qcap-icon {
  color: currentColor;
  opacity: 0.95;
}

#agy-quick-capsule-bar button.agy-qcap-btn:active:not(:disabled) {
  transform: scale(0.98);
}

#agy-quick-capsule-bar button.agy-qcap-more-btn {
  padding: 0 7px;
  gap: 3px;
  color: var(--ag-text-muted, #a1a1aa);
  background: transparent;
  border-color: var(--ag-border-subcard, rgba(161, 161, 170, 0.18));
}

#agy-quick-capsule-bar button.agy-qcap-more-btn[aria-expanded="true"] {
  background: var(--ag-bg-control-hover, rgba(161, 161, 170, 0.16));
  border-color: var(--ag-accent-border, rgba(161, 161, 170, 0.34));
  color: var(--ag-text-primary, #ffffff);
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-more-btn {
  color: var(--ag-text-muted, #52525b);
  background: transparent;
  border-color: var(--ag-border-subcard, rgba(10, 10, 12, 0.12));
}

html[data-agy-theme="light"] #agy-quick-capsule-bar button.agy-qcap-more-btn[aria-expanded="true"] {
  background: var(--ag-bg-control-hover, rgba(10, 10, 12, 0.08));
  border-color: var(--ag-accent-border, rgba(10, 10, 12, 0.22));
  color: var(--ag-text-primary, #0a0a0c);
}

#agy-qcap-more-menu {
  position: fixed;
  z-index: 2147483000;
  min-width: 172px;
  max-width: min(260px, calc(100vw - 16px));
  max-height: min(300px, 50vh);
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-card, rgba(113, 113, 122, 0.24));
  background: var(--ag-bg-panel, var(--background, #18181b));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

html[data-agy-theme="light"] #agy-qcap-more-menu {
  background: var(--ag-bg-panel, #ffffff);
  border-color: var(--ag-border-card, rgba(10, 10, 12, 0.14));
  box-shadow: 0 8px 24px rgba(10, 10, 12, 0.12);
}

#agy-qcap-more-menu[hidden] {
  display: none !important;
}

#agy-qcap-more-menu .agy-qcap-menu-item {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 28px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--ag-text-primary, #e4e4e7);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.2;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  box-sizing: border-box;
  transition: background-color 110ms ease, color 110ms ease;
}

html[data-agy-theme="light"] #agy-qcap-more-menu .agy-qcap-menu-item {
  color: var(--ag-text-primary, #18181b);
}

#agy-qcap-more-menu .agy-qcap-menu-item:hover {
  background: var(--ag-bg-control-hover, rgba(161, 161, 170, 0.16));
}

html[data-agy-theme="light"] #agy-qcap-more-menu .agy-qcap-menu-item:hover {
  background: var(--ag-bg-control-hover, rgba(10, 10, 12, 0.06));
}

#agy-qcap-more-menu .agy-qcap-menu-item:focus-visible {
  outline: 2px solid var(--ag-focus-ring, rgba(113, 113, 122, 0.45));
  outline-offset: -2px;
}

#agy-qcap-more-menu .agy-qcap-menu-item .agy-qcap-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  color: var(--ag-text-muted, #a1a1aa);
}

#agy-qcap-more-menu .agy-qcap-menu-item .agy-qcap-label {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#agy-qcap-more-menu .agy-qcap-menu-badge {
  flex-shrink: 0;
  font-size: 9.5px;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 999px;
  color: var(--ag-text-muted, #a1a1aa);
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.14));
}

#agy-qcap-more-menu .agy-qcap-menu-item[data-risk="warn"] {
  color: var(--ag-ring-warn, #f59e0b);
}

#agy-qcap-more-menu .agy-qcap-menu-item[data-risk="danger"] {
  color: var(--ag-ring-danger, #ef4444);
}

#agy-quick-capsule-bar button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

#agy-quick-capsule-bar button:focus-visible,
#agy-next-step-ghost:focus-visible,
#agy-next-step-ghost button:focus-visible,
#agy-prompt-opt-wrap button:focus-visible,
#agy-prompt-opt-status:focus-visible,
#agy-composer-float-toast:focus-visible,
.agy-secret-guard-btn:focus-visible {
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
  gap: 3px;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  padding: 0 2px;
  margin: 0 0 3px 0;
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
  height: 20px;
  max-width: 100%;
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  padding: 0 6px 0 3px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 450;
  line-height: 1;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ag-text-muted, #a1a1aa);
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

html[data-agy-theme="light"] #agy-next-step-ghost .agy-ns-accept {
  background: transparent;
  border-color: transparent;
  color: var(--ag-text-muted, #71717a);
}

#agy-next-step-ghost .agy-ns-accept:hover {
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.12));
  border-color: var(--ag-border-subcard, rgba(113, 113, 122, 0.22));
  color: var(--ag-text-primary, #f4f4f5);
}

html[data-agy-theme="light"] #agy-next-step-ghost .agy-ns-accept:hover {
  background: var(--ag-bg-control, rgba(10, 10, 12, 0.055));
  border-color: var(--ag-border-subcard, rgba(10, 10, 12, 0.14));
  color: var(--ag-text-primary, #0a0a0c);
}

#agy-next-step-ghost .agy-ns-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.72;
}

#agy-next-step-ghost .agy-ns-text {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ag-text-secondary, inherit);
}

#agy-next-step-ghost .agy-ns-accept:hover .agy-ns-text {
  color: var(--ag-text-primary, inherit);
}

#agy-next-step-ghost .agy-ns-kbd {
  display: inline-flex;
  align-items: center;
  height: 15px;
  padding: 0 4px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 500;
  line-height: 1;
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.10));
  border: 1px solid var(--ag-border-subcard, rgba(113, 113, 122, 0.18));
  color: var(--ag-text-muted, #a1a1aa);
  opacity: 0.78;
  flex-shrink: 0;
}

#agy-next-step-ghost .agy-ns-cycle {
  appearance: none;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 5px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ag-text-muted, #a1a1aa);
  opacity: 0.8;
  cursor: pointer;
  flex-shrink: 0;
  white-space: nowrap;
  box-sizing: border-box;
  transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
}

#agy-next-step-ghost .agy-ns-cycle:hover {
  background: var(--ag-bg-control, rgba(113, 113, 122, 0.14));
  color: var(--ag-text-primary, #f4f4f5);
  opacity: 1;
}

html[data-agy-theme="light"] #agy-next-step-ghost .agy-ns-cycle:hover {
  background: var(--ag-bg-control, rgba(10, 10, 12, 0.06));
  color: var(--ag-text-primary, #0a0a0c);
  opacity: 1;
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

@media (max-width: 600px), (max-height: 560px) {
  .surface-composer,
  [data-testid="agent-input-box"] {
    margin-bottom: max(14px, var(--ag-safe-bottom, 36px)) !important;
  }
}

html[data-agy-compact-viewport="true"] .surface-composer,
html[data-agy-compact-viewport="true"] [data-testid="agent-input-box"],
html[data-agy-short-viewport="true"] .surface-composer,
html[data-agy-short-viewport="true"] [data-testid="agent-input-box"] {
  margin-bottom: max(14px, var(--ag-safe-bottom, 36px)) !important;
}

#agy-secret-guard-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.56);
  padding: 16px;
}

.agy-secret-guard-dialog {
  width: min(460px, 92vw);
  max-height: min(80vh, calc(100vh - 32px));
  overflow-y: auto;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 12px;
  border: 1px solid rgba(239, 68, 68, 0.45);
  background: var(--ag-bg-panel, var(--background, #18181b));
  color: var(--ag-text-main, var(--foreground, #f4f4f5));
  box-shadow: var(--ag-shadow-panel, 0 18px 42px rgba(0, 0, 0, 0.45));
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
  flex-shrink: 0;
}

.agy-secret-guard-subtitle {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ag-text-muted, var(--muted-foreground, #a1a1aa));
  flex-shrink: 0;
}

.agy-secret-guard-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 auto;
  min-height: 0;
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
  flex-shrink: 0;
}

.agy-secret-guard-btn {
  appearance: none;
  min-height: 28px;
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
  background: var(--ag-primary-bg, #e4e4e7);
  border-color: var(--ag-primary-bg, #e4e4e7);
  color: var(--ag-primary-fg, #101010);
  font-weight: 600;
}

.agy-secret-guard-btn[data-variant="primary"]:hover {
  opacity: 0.9;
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
  background: var(--ag-primary-bg, #18181b);
  border-color: var(--ag-primary-bg, #18181b);
  color: var(--ag-primary-fg, #ffffff);
}

html[data-agy-theme="light"] .agy-secret-guard-btn[data-variant="danger"] {
  border-color: rgba(220, 38, 38, 0.45);
  color: #b91c1c;
}

html[data-agy-theme="light"] .agy-secret-guard-btn[data-variant="danger"]:hover {
  background: rgba(220, 38, 38, 0.1);
}

@media (prefers-reduced-motion: reduce) {
  .agy-opt-spin {
    animation: none;
  }
  #agy-quick-capsule-bar button.agy-qcap-btn,
  #agy-quick-capsule-bar button.agy-qcap-btn .agy-qcap-icon,
  .agy-secret-guard-btn {
    transition: none;
  }
}

/* External Agent Mention & GUI Candidate Menu */
#agy-ext-agent-menu {
  position: absolute;
  left: 2px;
  bottom: calc(100% + 6px);
  z-index: 60;
  width: min(360px, calc(100vw - 32px));
  max-height: min(300px, 50vh);
  overflow-y: auto;
  padding: 6px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.22));
  background: var(--ag-bg-elevated, #18181b);
  color: var(--ag-text-primary, #f4f4f5);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

html[data-agy-theme="light"] #agy-ext-agent-menu {
  background: var(--ag-bg-elevated, #ffffff);
  color: var(--ag-text-primary, #18181b);
  border-color: var(--ag-border-subcard, rgba(15, 23, 42, 0.12));
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
}

.agy-ext-menu-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px 6px;
  font-size: 11px;
  color: var(--ag-text-muted, #a1a1aa);
  border-bottom: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.14));
  margin-bottom: 4px;
}

.agy-ext-menu-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font-size: 12px;
  box-sizing: border-box;
}

.agy-ext-menu-item:hover,
.agy-ext-menu-item[data-active="true"] {
  background: rgba(167, 139, 250, 0.14);
  border-color: var(--ag-custom-token-accent, #a78bfa);
}

.agy-ext-menu-item[data-available="false"] {
  opacity: 0.68;
}

.agy-ext-menu-item:focus-visible {
  outline: 2px solid var(--ag-custom-token-accent, #a78bfa);
  outline-offset: 1px;
}

.agy-ext-menu-item-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.agy-ext-menu-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 12px;
}

.agy-ext-menu-id {
  font-size: 11px;
  color: var(--ag-text-muted, #a1a1aa);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.agy-ext-menu-desc {
  font-size: 11px;
  color: var(--ag-text-secondary, #a1a1aa);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agy-ext-menu-badge {
  flex-shrink: 0;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.24));
  color: var(--ag-text-secondary, #d4d4d8);
}

.agy-ext-menu-guide {
  margin-top: 4px;
  padding: 8px;
  border-radius: 7px;
  background: var(--ag-bg-control, rgba(161, 161, 170, 0.08));
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.16));
  font-size: 11px;
  line-height: 1.45;
}

.agy-ext-menu-guide code {
  display: block;
  margin-top: 4px;
  padding: 4px 6px;
  border-radius: 5px;
  background: rgba(0, 0, 0, 0.24);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  word-break: break-all;
}

html[data-agy-theme="light"] .agy-ext-menu-guide code {
  background: rgba(15, 23, 42, 0.06);
}

/* Worktree Target Confirmation Bar & Running Status */
#agy-delegation-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  margin-bottom: 6px;
  border-radius: 8px;
  border: 1px solid var(--ag-custom-token-accent, #a78bfa);
  background: rgba(167, 139, 250, 0.08);
  color: var(--ag-text-primary, #f4f4f5);
  font-size: 11.5px;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

html[data-agy-theme="light"] #agy-delegation-bar {
  color: var(--ag-text-primary, #18181b);
  background: rgba(167, 139, 250, 0.10);
}

.agy-del-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.agy-del-agent-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--ag-custom-token-accent, #a78bfa);
  color: #18181b;
  font-weight: 600;
  font-size: 11px;
}

.agy-del-select {
  max-width: 240px;
  height: 24px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.26));
  background: var(--ag-bg-control, rgba(24, 24, 27, 0.72));
  color: inherit;
  font-size: 11px;
}

html[data-agy-theme="light"] .agy-del-select {
  background: #ffffff;
}

.agy-del-dirty-hint {
  font-size: 11px;
  color: #ef4444;
}

.agy-del-btn {
  appearance: none;
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.24));
  background: var(--ag-bg-control, rgba(161, 161, 170, 0.1));
  color: inherit;
  font-size: 11px;
  cursor: pointer;
}

.agy-del-btn:focus-visible {
  outline: 2px solid var(--ag-custom-token-accent, #a78bfa);
  outline-offset: 1px;
}

/* Open Artifact Style Handoff Card in Chat Stream */
.agy-handoff-cards-container {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0 6px;
  width: 100%;
  box-sizing: border-box;
}

.agy-handoff-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.22));
  background: var(--ag-bg-control, rgba(24, 24, 27, 0.56));
  color: var(--ag-text-primary, #f4f4f5);
  box-sizing: border-box;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
}

html[data-agy-theme="light"] .agy-handoff-card {
  background: var(--ag-bg-control, rgba(15, 23, 42, 0.03));
  border-color: var(--ag-border-subcard, rgba(15, 23, 42, 0.12));
  color: var(--ag-text-primary, #18181b);
}

.agy-handoff-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.agy-handoff-card-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  min-width: 0;
}

.agy-handoff-badge {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.28));
  color: var(--ag-text-secondary, #d4d4d8);
}

html[data-agy-theme="light"] .agy-handoff-badge {
  color: var(--ag-text-secondary, #3f3f46);
}

.agy-handoff-summary {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ag-text-secondary, #d4d4d8);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

html[data-agy-theme="light"] .agy-handoff-summary {
  color: var(--ag-text-secondary, #3f3f46);
}

.agy-handoff-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--ag-text-muted, #a1a1aa);
}

.agy-handoff-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.agy-handoff-btn {
  appearance: none;
  height: 24px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--ag-border-subcard, rgba(161, 161, 170, 0.24));
  background: var(--ag-bg-control, rgba(161, 161, 170, 0.1));
  color: inherit;
}

.agy-handoff-btn[data-variant="primary"] {
  background: var(--ag-custom-token-accent, #a78bfa);
  border-color: var(--ag-custom-token-accent, #a78bfa);
  color: #18181b;
  font-weight: 600;
}

.agy-handoff-btn:focus-visible {
  outline: 2px solid var(--ag-custom-token-accent, #a78bfa);
  outline-offset: 1px;
}

.agy-handoff-fallback {
  margin-top: 4px;
  padding: 8px;
  border-radius: 6px;
  border: 1px dashed var(--ag-border-subcard, rgba(161, 161, 170, 0.26));
  font-size: 11.5px;
  line-height: 1.45;
}

@media (max-width: 600px), (max-height: 560px) {
  #agy-quick-capsule-bar {
    gap: 6px;
  }
  #agy-quick-capsule-bar button.agy-qcap-btn,
  #agy-quick-capsule-bar button.agy-ext-agent-trigger {
    min-height: 32px;
    height: auto;
    padding: 4px 10px;
    font-size: 12px;
  }
  #agy-qcap-more-menu {
    max-width: calc(100vw - 16px);
    max-height: min(260px, calc(100vh - 120px - var(--ag-safe-bottom, 36px)));
  }
  #agy-qcap-more-menu .agy-qcap-menu-item {
    min-height: 36px;
    padding: 6px 10px;
    font-size: 12.5px;
  }
  #agy-ext-agent-menu {
    left: 0;
    right: 0;
    width: auto;
    max-width: calc(100vw - 16px);
    max-height: min(240px, calc(100vh - 160px - var(--ag-safe-bottom, 36px)));
  }
  .agy-ext-menu-item {
    min-height: 36px;
    padding: 8px 10px;
  }
  .agy-ext-menu-desc {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  #agy-secret-guard-backdrop {
    padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
  }
  .agy-secret-guard-dialog {
    width: calc(100vw - 16px);
    max-width: calc(100vw - 16px);
    max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
    padding: 14px;
  }
  .agy-secret-guard-btn {
    min-height: 36px;
    padding: 8px 14px;
  }
  #agy-delegation-bar {
    gap: 8px;
    padding: 8px 10px;
  }
  .agy-del-select {
    max-width: 100%;
    min-height: 32px;
  }
  .agy-del-btn,
  .agy-handoff-btn,
  #agy-prompt-opt-wrap button,
  #agy-next-step-ghost .agy-ns-accept,
  #agy-next-step-ghost .agy-ns-cycle {
    min-height: 32px;
  }
}

html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar[data-position] {
  gap: 6px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  padding: 6px 2px 9px;
  touch-action: pan-x;
  -webkit-overflow-scrolling: touch;
}
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar[data-position]::-webkit-scrollbar {
  display: none;
}
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar[data-fade="right"] {
  mask-image: linear-gradient(to right, black 84%, transparent 100%);
  -webkit-mask-image: linear-gradient(to right, black 84%, transparent 100%);
}
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar[data-fade="left"] {
  mask-image: linear-gradient(to left, black 84%, transparent 100%);
  -webkit-mask-image: linear-gradient(to left, black 84%, transparent 100%);
}
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar[data-fade="both"] {
  mask-image: linear-gradient(to right, transparent 0%, black 12%, black 88%, transparent 100%);
  -webkit-mask-image: linear-gradient(to right, transparent 0%, black 12%, black 88%, transparent 100%);
}
html[data-agy-short-viewport="true"] #agy-quick-capsule-bar {
  gap: 6px;
}
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar button.agy-qcap-btn,
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar button.agy-ext-agent-trigger {
  position: relative;
  min-width: 44px;
  height: 28px;
  min-height: 28px;
  padding: 0 11px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  justify-content: center;
  flex-shrink: 0;
}
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar button.agy-qcap-btn::after,
html[data-agy-compact-viewport="true"] #agy-quick-capsule-bar button.agy-ext-agent-trigger::after {
  content: '';
  position: absolute;
  inset: -10px -2px;
}
html[data-agy-short-viewport="true"] #agy-quick-capsule-bar button.agy-qcap-btn,
html[data-agy-short-viewport="true"] #agy-quick-capsule-bar button.agy-ext-agent-trigger {
  min-height: 32px;
  height: auto;
  padding: 4px 10px;
  font-size: 12px;
}
html[data-agy-compact-viewport="true"] #agy-qcap-more-menu,
html[data-agy-short-viewport="true"] #agy-qcap-more-menu {
  max-width: calc(100vw - 16px);
  max-height: min(260px, calc(100vh - 120px - var(--ag-safe-bottom, 36px)));
}
html[data-agy-compact-viewport="true"] #agy-qcap-more-menu .agy-qcap-menu-item,
html[data-agy-short-viewport="true"] #agy-qcap-more-menu .agy-qcap-menu-item {
  min-height: 36px;
  padding: 6px 10px;
  font-size: 12.5px;
}
html[data-agy-compact-viewport="true"] #agy-ext-agent-menu,
html[data-agy-short-viewport="true"] #agy-ext-agent-menu {
  left: 0;
  right: 0;
  width: auto;
  max-width: calc(100vw - 16px);
  max-height: min(240px, calc(100vh - 160px - var(--ag-safe-bottom, 36px)));
}
html[data-agy-compact-viewport="true"] .agy-ext-menu-item,
html[data-agy-short-viewport="true"] .agy-ext-menu-item {
  min-height: 36px;
  padding: 8px 10px;
}
html[data-agy-compact-viewport="true"] .agy-ext-menu-desc,
html[data-agy-short-viewport="true"] .agy-ext-menu-desc {
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
html[data-agy-compact-viewport="true"] #agy-secret-guard-backdrop,
html[data-agy-short-viewport="true"] #agy-secret-guard-backdrop {
  padding: 8px 8px calc(8px + var(--ag-safe-bottom, 36px)) 8px;
}
html[data-agy-compact-viewport="true"] .agy-secret-guard-dialog,
html[data-agy-short-viewport="true"] .agy-secret-guard-dialog {
  width: calc(100vw - 16px);
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px - var(--ag-safe-bottom, 36px));
  padding: 14px;
}
html[data-agy-compact-viewport="true"] .agy-secret-guard-btn,
html[data-agy-short-viewport="true"] .agy-secret-guard-btn {
  min-height: 36px;
  padding: 8px 14px;
}
html[data-agy-compact-viewport="true"] #agy-delegation-bar,
html[data-agy-short-viewport="true"] #agy-delegation-bar {
  gap: 8px;
  padding: 8px 10px;
}
html[data-agy-compact-viewport="true"] .agy-del-select,
html[data-agy-short-viewport="true"] .agy-del-select {
  max-width: 100%;
  min-height: 32px;
}
html[data-agy-compact-viewport="true"] .agy-del-btn,
html[data-agy-compact-viewport="true"] .agy-handoff-btn,
html[data-agy-compact-viewport="true"] #agy-prompt-opt-wrap button,
html[data-agy-compact-viewport="true"] #agy-next-step-ghost .agy-ns-accept,
html[data-agy-compact-viewport="true"] #agy-next-step-ghost .agy-ns-cycle,
html[data-agy-short-viewport="true"] .agy-del-btn,
html[data-agy-short-viewport="true"] .agy-handoff-btn,
html[data-agy-short-viewport="true"] #agy-prompt-opt-wrap button,
html[data-agy-short-viewport="true"] #agy-next-step-ghost .agy-ns-accept,
html[data-agy-short-viewport="true"] #agy-next-step-ghost .agy-ns-cycle {
  min-height: 32px;
}
`.trim();

module.exports = {
  COMPOSER_STYLES
};
