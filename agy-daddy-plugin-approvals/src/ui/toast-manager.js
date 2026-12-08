'use strict';

const { TOAST_DURATION_MS } = require('../constants');
const { TOAST_STYLES } = require('../styles');
const { clearNode, createEl, createShadowHost } = require('./dom-helpers');

const TOAST_HOST_ID = 'agy-approvals-toast-host';

function createToastManager({ doc }) {
  let host = null;
  let container = null;
  const items = [];
  let seq = 0;

  function ensureHost() {
    if (!doc.body) return null;
    if (!host) {
      const created = createShadowHost(doc, TOAST_HOST_ID, TOAST_STYLES);
      host = created.host;
      container = created.container;
      doc.body.appendChild(host);
    }
    return container;
  }

  function render() {
    if (!container) return;
    clearNode(container);
    if (items.length === 0) {
      if (host && host.parentNode) {
        host.parentNode.removeChild(host);
      }
      host = null;
      container = null;
      return;
    }

    for (const item of items) {
      const card = createEl(doc, 'div', {
        className: `agy-a-toast${item.onClick ? ' agy-a-toast-clickable' : ''}`,
        attrs: {
          role: 'status',
          'data-testid': item.testId || 'approval-toast'
        },
        onClick: item.onClick ? () => {
          dismiss(item.id);
          item.onClick();
        } : undefined
      });
      card.appendChild(createEl(doc, 'div', {
        className: 'agy-a-toast-title',
        text: item.title
      }));
      if (item.subtitle || item.cta) {
        const sub = createEl(doc, 'div', { className: 'agy-a-toast-sub' });
        sub.appendChild(createEl(doc, 'span', { text: item.subtitle || '' }));
        if (item.cta) {
          sub.appendChild(createEl(doc, 'span', { text: item.cta }));
        }
        card.appendChild(sub);
      }
      container.appendChild(card);
    }
  }

  function dismiss(id) {
    const idx = items.findIndex((x) => x.id === id);
    if (idx >= 0) {
      const [removed] = items.splice(idx, 1);
      if (removed?.timer) clearTimeout(removed.timer);
      render();
    }
  }

  function show({ title, subtitle = '', cta = '', testId = 'approval-toast', durationMs = TOAST_DURATION_MS, onClick = null }) {
    if (!ensureHost()) return null;
    const id = ++seq;
    const timer = setTimeout(() => dismiss(id), Math.max(500, Number(durationMs) || TOAST_DURATION_MS));
    items.push({ id, title, subtitle, cta, testId, onClick, timer });
    if (items.length > 3) {
      const oldest = items.shift();
      if (oldest?.timer) clearTimeout(oldest.timer);
    }
    render();
    return id;
  }

  function dispose() {
    while (items.length > 0) {
      const item = items.pop();
      if (item?.timer) clearTimeout(item.timer);
    }
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    container = null;
  }

  return {
    show,
    dismiss,
    dispose,
    getCount: () => items.length
  };
}

module.exports = {
  createToastManager,
  TOAST_HOST_ID
};
