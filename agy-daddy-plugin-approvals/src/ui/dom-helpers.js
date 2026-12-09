'use strict';

function clearNode(node) {
  if (!node) return;
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function createEl(doc, tag, opts = {}, children = []) {
  const el = doc.createElement(tag);
  if (opts.className) el.className = opts.className;
  if (opts.text !== undefined) el.textContent = String(opts.text);
  if (opts.title !== undefined) el.setAttribute('title', String(opts.title));
  if (opts.type !== undefined) el.setAttribute('type', String(opts.type));
  if (opts.attrs && typeof opts.attrs === 'object') {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (v !== undefined && v !== null) {
        el.setAttribute(k, String(v));
      }
    }
  }
  if (opts.onClick) {
    el.addEventListener('click', opts.onClick);
  }
  for (const child of children) {
    if (child) el.appendChild(child);
  }
  return el;
}

function createShadowHost(doc, id, cssText) {
  const existing = doc.getElementById(id);
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
  const host = doc.createElement('div');
  host.id = id;
  const docEl = doc.documentElement;
  if (docEl?.getAttribute?.('data-agy-compact-viewport') === 'true') {
    host.setAttribute?.('data-agy-compact-viewport', 'true');
  }
  if (docEl?.getAttribute?.('data-agy-short-viewport') === 'true') {
    host.setAttribute?.('data-agy-short-viewport', 'true');
  }
  let root = host;
  if (typeof host.attachShadow === 'function') {
    root = host.attachShadow({ mode: 'open' });
  }
  if (cssText) {
    const style = doc.createElement('style');
    style.textContent = cssText;
    root.appendChild(style);
  }
  const container = doc.createElement('div');
  root.appendChild(container);
  return { host, root, container };
}

function buildTopbarBellSvg(hasPending) {
  const stroke = hasPending ? '#dc2626' : 'currentColor';
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2a3.5 3.5 0 0 0-3.5 3.5v2.3c0 .6-.2 1.2-.6 1.7L3 10.7h10l-.9-1.2a2.8 2.8 0 0 1-.6-1.7V5.5A3.5 3.5 0 0 0 8 2Z" stroke="${stroke}" stroke-width="1.35" stroke-linejoin="round"/><path d="M6.5 12.2a1.5 1.5 0 0 0 3 0" stroke="${stroke}" stroke-width="1.35" stroke-linecap="round"/></svg>`;
}

module.exports = {
  clearNode,
  createEl,
  createShadowHost,
  buildTopbarBellSvg
};
