'use strict';

const { createEl, clearNode } = require('./dom-helpers');

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSafeUrl(rawUrl) {
  const cleaned = String(rawUrl || '')
    .replace(/[\u0000-\u001f\u007f\s]+/g, '')
    .trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('mailto:')) {
    return cleaned;
  }
  return null;
}

/**
 * Parse inline markdown tokens into structured segments without ever interpreting raw HTML.
 * Each token is one of: text, code, bold, italic, link.
 */
function tokenizeInline(line) {
  const src = String(line ?? '');
  const tokens = [];
  let i = 0;

  while (i < src.length) {
    // Inline code: `...`
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        tokens.push({ type: 'code', text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (src[i] === '[') {
      const closeBracket = src.indexOf(']', i + 1);
      if (closeBracket > i + 1 && src[closeBracket + 1] === '(') {
        const closeParen = src.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = src.slice(i + 1, closeBracket);
          const rawUrl = src.slice(closeBracket + 2, closeParen).trim();
          const safeUrl = sanitizeSafeUrl(rawUrl);
          if (safeUrl) {
            tokens.push({ type: 'link', text: label, href: safeUrl });
          } else {
            tokens.push({ type: 'text', text: label });
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold: **...**
    if (src[i] === '*' && src[i + 1] === '*') {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) {
        tokens.push({ type: 'bold', text: src.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Italic: *...*
    if (src[i] === '*' && src[i + 1] !== '*') {
      const end = src.indexOf('*', i + 1);
      if (end > i + 1) {
        tokens.push({ type: 'italic', text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Plain text until next potential delimiter
    let next = i + 1;
    while (next < src.length && src[next] !== '`' && src[next] !== '[' && src[next] !== '*') {
      next++;
    }
    const chunk = src.slice(i, next);
    if (tokens.length > 0 && tokens[tokens.length - 1].type === 'text') {
      tokens[tokens.length - 1].text += chunk;
    } else {
      tokens.push({ type: 'text', text: chunk });
    }
    i = next;
  }

  return tokens;
}

function parseMarkdownBlocks(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().slice(0, 32);
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      blocks.push({ type: 'codeblock', lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading (# .. ####)
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ type: 'heading', level: hMatch[1].length, text: hMatch[2] });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join(' ') });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur
        || cur.startsWith('```')
        || /^(#{1,4})\s+/.test(cur)
        || cur.startsWith('>')
        || /^[-*+]\s+/.test(cur)
        || /^\d+\.\s+/.test(cur)
        || /^(-{3,}|\*{3,}|_{3,})$/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    }
  }

  return blocks;
}

function tokensToSafeHtml(tokens) {
  return tokens.map((tok) => {
    if (tok.type === 'code') return `<code>${escapeHtml(tok.text)}</code>`;
    if (tok.type === 'bold') return `<strong>${escapeHtml(tok.text)}</strong>`;
    if (tok.type === 'italic') return `<em>${escapeHtml(tok.text)}</em>`;
    if (tok.type === 'link') {
      return `<a href="${escapeHtml(tok.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tok.text)}</a>`;
    }
    return escapeHtml(tok.text);
  }).join('');
}

function renderMarkdownToSafeHtml(markdown) {
  const blocks = parseMarkdownBlocks(markdown);
  if (blocks.length === 0) return '';
  return blocks.map((b) => {
    if (b.type === 'heading') {
      const tag = `h${Math.min(Math.max(b.level, 1), 4)}`;
      return `<${tag}>${tokensToSafeHtml(tokenizeInline(b.text))}</${tag}>`;
    }
    if (b.type === 'codeblock') {
      const cls = b.lang ? ` data-lang="${escapeHtml(b.lang)}"` : '';
      return `<pre${cls}><code>${escapeHtml(b.code)}</code></pre>`;
    }
    if (b.type === 'hr') return '<hr>';
    if (b.type === 'blockquote') return `<blockquote>${tokensToSafeHtml(tokenizeInline(b.text))}</blockquote>`;
    if (b.type === 'ul') {
      return `<ul>${b.items.map((item) => `<li>${tokensToSafeHtml(tokenizeInline(item))}</li>`).join('')}</ul>`;
    }
    if (b.type === 'ol') {
      return `<ol>${b.items.map((item) => `<li>${tokensToSafeHtml(tokenizeInline(item))}</li>`).join('')}</ol>`;
    }
    return `<p>${tokensToSafeHtml(tokenizeInline(b.text))}</p>`;
  }).join('\n');
}

function appendInlineNodes(doc, parentEl, text) {
  const tokens = tokenizeInline(text);
  for (const tok of tokens) {
    if (tok.type === 'code') {
      parentEl.appendChild(createEl(doc, 'code', { className: 'agy-ar-inline-code', text: tok.text }));
    } else if (tok.type === 'bold') {
      parentEl.appendChild(createEl(doc, 'strong', { text: tok.text }));
    } else if (tok.type === 'italic') {
      parentEl.appendChild(createEl(doc, 'em', { text: tok.text }));
    } else if (tok.type === 'link') {
      parentEl.appendChild(createEl(doc, 'a', {
        className: 'agy-ar-link',
        text: tok.text,
        attrs: {
          href: tok.href,
          target: '_blank',
          rel: 'noopener noreferrer'
        }
      }));
    } else {
      const textNode = typeof doc.createTextNode === 'function'
        ? doc.createTextNode(tok.text)
        : createEl(doc, 'span', { text: tok.text });
      parentEl.appendChild(textNode);
    }
  }
}

/**
 * Render markdown safely into DOM nodes using createElement + textContent (zero innerHTML).
 */
function renderSafeMarkdown(doc, markdown, containerEl) {
  clearNode(containerEl);
  const blocks = parseMarkdownBlocks(markdown);
  for (const b of blocks) {
    if (b.type === 'heading') {
      const tag = `h${Math.min(Math.max(b.level, 1), 4)}`;
      const hEl = createEl(doc, tag, { className: `agy-ar-md-h agy-ar-md-h${b.level}` });
      appendInlineNodes(doc, hEl, b.text);
      containerEl.appendChild(hEl);
    } else if (b.type === 'codeblock') {
      const pre = createEl(doc, 'pre', {
        className: 'agy-ar-md-pre',
        attrs: b.lang ? { 'data-lang': b.lang } : {}
      });
      pre.appendChild(createEl(doc, 'code', { text: b.code }));
      containerEl.appendChild(pre);
    } else if (b.type === 'hr') {
      containerEl.appendChild(createEl(doc, 'hr', { className: 'agy-ar-md-hr' }));
    } else if (b.type === 'blockquote') {
      const bq = createEl(doc, 'blockquote', { className: 'agy-ar-md-quote' });
      appendInlineNodes(doc, bq, b.text);
      containerEl.appendChild(bq);
    } else if (b.type === 'ul' || b.type === 'ol') {
      const list = createEl(doc, b.type, { className: 'agy-ar-md-list' });
      for (const item of b.items) {
        const li = createEl(doc, 'li');
        appendInlineNodes(doc, li, item);
        list.appendChild(li);
      }
      containerEl.appendChild(list);
    } else {
      const p = createEl(doc, 'p', { className: 'agy-ar-md-p' });
      appendInlineNodes(doc, p, b.text);
      containerEl.appendChild(p);
    }
  }
  return containerEl;
}

module.exports = {
  escapeHtml,
  sanitizeSafeUrl,
  tokenizeInline,
  parseMarkdownBlocks,
  renderMarkdownToSafeHtml,
  renderSafeMarkdown
};
