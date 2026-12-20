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
  '[data-testid*="archive" i]:not([data-testid*="unarchive" i])',
  '[aria-label*="archive" i]:not([aria-label*="unarchive" i]):not([aria-label*="Désarchiver"]):not([aria-label*="désarchiver"]):not([aria-label*="DÉSARCHIVER"]):not([aria-label*="desarchiver" i])',
  '[title*="archive" i]:not([title*="unarchive" i]):not([title*="Désarchiver"]):not([title*="désarchiver"]):not([title*="DÉSARCHIVER"]):not([title*="desarchiver" i])',
  '[aria-label*="归档"]:not([aria-label*="取消归档"])',
  '[title*="归档"]:not([title*="取消归档"])',
  '[aria-label*="封存"]:not([aria-label*="取消封存"])',
  '[title*="封存"]:not([title*="取消封存"])',
  '[aria-label*="アーカイブ"]:not([aria-label*="解除"])',
  '[title*="アーカイブ"]:not([title*="解除"])',
  '[aria-label*="보관"]:not([aria-label*="해제"])',
  '[title*="보관"]:not([title*="해제"])',
  '[aria-label*="archivar" i]:not([aria-label*="desarchivar" i])',
  '[title*="archivar" i]:not([title*="desarchivar" i])',
  '[aria-label*="archiver" i]:not([aria-label*="Désarchiver"]):not([aria-label*="désarchiver"]):not([aria-label*="DÉSARCHIVER"]):not([aria-label*="desarchiver" i])',
  '[title*="archiver" i]:not([title*="Désarchiver"]):not([title*="désarchiver"]):not([title*="DÉSARCHIVER"]):not([title*="desarchiver" i])',
  '[aria-label*="archivieren" i]:not([aria-label*="entarchivieren" i])',
  '[title*="archivieren" i]:not([title*="entarchivieren" i])',
  '[aria-label*="Arquivar"]:not([aria-label*="Desarquivar"]):not([aria-label*="desarquivar"])',
  '[aria-label*="arquivar"]:not([aria-label*="Desarquivar"]):not([aria-label*="desarquivar"])',
  '[title*="Arquivar"]:not([title*="Desarquivar"]):not([title*="desarquivar"])',
  '[title*="arquivar"]:not([title*="Desarquivar"]):not([title*="desarquivar"])',
  '[aria-label*="Archivia"]:not([aria-label*="archivio"])',
  '[aria-label*="archivia"]:not([aria-label*="archivio"])',
  '[title*="Archivia"]:not([title*="archivio"])',
  '[title*="archivia"]:not([title*="archivio"])',
  '[aria-label*="Архивировать"]:not([aria-label*="Разархивировать"])',
  '[aria-label*="архивировать"]:not([aria-label*="Разархивировать"]):not([aria-label*="разархивировать"])',
  '[title*="Архивировать"]:not([title*="Разархивировать"])',
  '[title*="архивировать"]:not([title*="Разархивировать"]):not([title*="разархивировать"])'
];

const NATIVE_PIN_PREDICATES = [
  '[data-testid*="pin" i]:not([data-testid*="unpin" i])',
  '[aria-label*="pin" i]:not([aria-label*="unpin" i])',
  '[title*="pin" i]:not([title*="unpin" i])',
  '[aria-label*="固定"]:not([aria-label*="取消固定"])',
  '[title*="固定"]:not([title*="取消固定"])',
  '[aria-label*="置顶"]:not([aria-label*="取消置顶"])',
  '[title*="置顶"]:not([title*="取消置顶"])',
  '[aria-label*="置頂"]:not([aria-label*="取消置頂"])',
  '[title*="置頂"]:not([title*="取消置頂"])',
  '[aria-label*="釘選"]:not([aria-label*="取消釘選"])',
  '[title*="釘選"]:not([title*="取消釘選"])',
  '[aria-label*="ピン留め"]:not([aria-label*="解除"])',
  '[title*="ピン留め"]:not([title*="解除"])',
  '[aria-label*="고정"]:not([aria-label*="해제"])',
  '[title*="고정"]:not([title*="해제"])',
  '[aria-label*="anclar" i]:not([aria-label*="desanclar" i])',
  '[title*="anclar" i]:not([title*="desanclar" i])',
  '[aria-label*="fijar" i]:not([aria-label*="desfijar" i])',
  '[title*="fijar" i]:not([title*="desfijar" i])',
  '[aria-label*="Épingler"]',
  '[aria-label*="épingler"]',
  '[title*="Épingler"]',
  '[title*="épingler"]',
  '[aria-label*="anheften" i]:not([aria-label*="aufheben" i])',
  '[title*="anheften" i]:not([title*="aufheben" i])',
  '[aria-label*="fissa" i]:not([aria-label*="rimuovi" i])',
  '[title*="fissa" i]:not([title*="rimuovi" i])',
  '[aria-label*="Fixar"]:not([aria-label*="Desafixar"]):not([aria-label*="desafixar"])',
  '[aria-label*="fixar"]:not([aria-label*="Desafixar"]):not([aria-label*="desafixar"])',
  '[title*="Fixar"]:not([title*="Desafixar"]):not([title*="desafixar"])',
  '[title*="fixar"]:not([title*="Desafixar"]):not([title*="desafixar"])',
  '[aria-label*="Закрепить"]',
  '[aria-label*="закрепить"]',
  '[title*="Закрепить"]',
  '[title*="закрепить"]'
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
  NATIVE_ARCHIVE_PREDICATES,
  NATIVE_PIN_PREDICATES,
  NATIVE_ROW_CONTAINERS,
  buildNativeRowActionSelectors,
  createConversationActionVisibilityController
};
