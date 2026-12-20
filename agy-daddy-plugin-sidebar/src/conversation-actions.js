'use strict';

const HIDE_ARCHIVE_ATTR = 'data-agy-hide-conv-archive';
const HIDE_PIN_ATTR = 'data-agy-hide-conv-pin';

function buildNativeRowActionSelectors(rowSelector, attrPattern) {
  const excludeMenu = ':not([role="menuitem"]):not([role="menu"] *):not([role="listbox"] *):not([data-radix-menu-content] *)';
  const selectors = [];
  for (const tag of ['button', '[role="button"]']) {
    for (const pred of attrPattern) {
      selectors.push(`${rowSelector} ${tag}${pred}${excludeMenu}`);
    }
  }
  return selectors;
}

const NATIVE_ARCHIVE_PREDICATES = [
  '[data-testid*="archive" i]',
  '[aria-label*="archive" i]',
  '[title*="archive" i]',
  '[aria-label*="归档"]',
  '[title*="归档"]',
  '[aria-label*="歸檔"]',
  '[title*="歸檔"]',
  '[aria-label*="アーカイブ"]',
  '[title*="アーカイブ"]',
  '[aria-label*="보관"]',
  '[title*="보관"]',
  '[aria-label*="archivar" i]',
  '[title*="archivar" i]',
  '[aria-label*="archiver" i]',
  '[title*="archiver" i]',
  '[aria-label*="archivieren" i]',
  '[title*="archivieren" i]',
  '[aria-label*="archivia" i]',
  '[title*="archivia" i]',
  '[aria-label*="архивировать" i]',
  '[title*="архивировать" i]'
];

const NATIVE_PIN_PREDICATES = [
  '[data-testid*="pin" i]',
  '[aria-label*="pin" i]',
  '[title*="pin" i]',
  '[aria-label*="置顶"]',
  '[title*="置顶"]',
  '[aria-label*="置頂"]',
  '[title*="置頂"]',
  '[aria-label*="ピン留め"]',
  '[title*="ピン留め"]',
  '[aria-label*="고정"]',
  '[title*="고정"]',
  '[aria-label*="fijar" i]',
  '[title*="fijar" i]',
  '[aria-label*="épingler" i]',
  '[title*="épingler" i]',
  '[aria-label*="anheften" i]',
  '[title*="anheften" i]',
  '[aria-label*="fissare" i]',
  '[title*="fissare" i]',
  '[aria-label*="закрепить" i]',
  '[title*="закрепить" i]'
];

const NATIVE_ROW_CONTAINERS = [
  '[data-testid="conversation-row-sidebar"]',
  '[data-testid^="conversation-row"]',
  '[data-testid="conversation-list-sidebar"] [role="listitem"]'
];

const CONVERSATION_ACTIONS_HOST_CSS = `
${NATIVE_ROW_CONTAINERS.flatMap((row) => buildNativeRowActionSelectors(row, NATIVE_ARCHIVE_PREDICATES).map((sel) => `html[${HIDE_ARCHIVE_ATTR}="1"] ${sel}`)).join(',\n')} {
  display: none !important;
}
${NATIVE_ROW_CONTAINERS.flatMap((row) => buildNativeRowActionSelectors(row, NATIVE_PIN_PREDICATES).map((sel) => `html[${HIDE_PIN_ATTR}="1"] ${sel}`)).join(',\n')} {
  display: none !important;
}
`;

const CONVERSATION_ACTIONS_SHADOW_CSS = `
:host([${HIDE_ARCHIVE_ATTR}="1"]) .agy-sb-row-actions [data-action="toggle-archive-session"],
:host-context(html[${HIDE_ARCHIVE_ATTR}="1"]) .agy-sb-row-actions [data-action="toggle-archive-session"] {
  display: none !important;
}
:host([${HIDE_PIN_ATTR}="1"]) .agy-sb-row-actions [data-action="toggle-pin-session"],
:host-context(html[${HIDE_PIN_ATTR}="1"]) .agy-sb-row-actions [data-action="toggle-pin-session"] {
  display: none !important;
}
`;

/**
 * Pure CSS attribute-toggle controller for hiding inline archive/pin buttons
 * on native and enhanced conversation rows without touching context menus.
 */
/** @param {{ doc?: Document | null; getRootEls?: () => Element[] }} [opts] */
function createConversationActionVisibilityController({ doc = null, getRootEls } = {}) {
  let disposed = false;

  function collectTargets() {
    const targets = [];
    if (doc?.documentElement) targets.push(doc.documentElement);
    if (typeof getRootEls === 'function') {
      const extra = getRootEls();
      if (Array.isArray(extra)) {
        for (const el of extra) {
          if (el && !targets.includes(el)) targets.push(el);
        }
      }
    }
    return targets;
  }

  function sync({ showArchive = true, showPin = true } = {}) {
    if (disposed) return;
    const hideArchive = showArchive === false;
    const hidePin = showPin === false;
    for (const el of collectTargets()) {
      try {
        if (hideArchive) el.setAttribute?.(HIDE_ARCHIVE_ATTR, '1');
        else el.removeAttribute?.(HIDE_ARCHIVE_ATTR);
        if (hidePin) el.setAttribute?.(HIDE_PIN_ATTR, '1');
        else el.removeAttribute?.(HIDE_PIN_ATTR);
      } catch {}
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const el of collectTargets()) {
      try {
        el.removeAttribute?.(HIDE_ARCHIVE_ATTR);
        el.removeAttribute?.(HIDE_PIN_ATTR);
      } catch {}
    }
  }

  return {
    sync,
    dispose
  };
}

module.exports = {
  HIDE_ARCHIVE_ATTR,
  HIDE_PIN_ATTR,
  CONVERSATION_ACTIONS_HOST_CSS,
  CONVERSATION_ACTIONS_SHADOW_CSS,
  createConversationActionVisibilityController
};
