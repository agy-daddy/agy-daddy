(function (root) {
  'use strict';

  function createSvgSanitizer() {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const XLINK_NS = 'http://www.w3.org/1999/xlink';

    const DEFAULT_ELEMENT_WHITELIST = new Map([
      ['svg', 'svg'],
      ['g', 'g'],
      ['path', 'path'],
      ['circle', 'circle'],
      ['ellipse', 'ellipse'],
      ['rect', 'rect'],
      ['line', 'line'],
      ['polyline', 'polyline'],
      ['polygon', 'polygon'],
      ['defs', 'defs'],
      ['lineargradient', 'linearGradient'],
      ['radialgradient', 'radialGradient'],
      ['stop', 'stop'],
      ['title', 'title'],
      ['clippath', 'clipPath'],
      ['mask', 'mask'],
      ['use', 'use']
    ]);

    const EXTRA_TEXT_ELEMENTS = new Map([
      ['text', 'text'],
      ['tspan', 'tspan']
    ]);

    const VOID_OR_SHAPE_TAGS = new Set([
      'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'stop', 'use'
    ]);

    // 几何与样式属性白名单（键为小写，值为标准属性名）
    const SVG_ATTR_WHITELIST = new Map([
      ['xmlns', 'xmlns'],
      ['xmlns:xlink', 'xmlns:xlink'],
      ['viewbox', 'viewBox'],
      ['preserveaspectratio', 'preserveAspectRatio'],
      ['width', 'width'],
      ['height', 'height'],
      ['x', 'x'],
      ['y', 'y'],
      ['x1', 'x1'],
      ['y1', 'y1'],
      ['x2', 'x2'],
      ['y2', 'y2'],
      ['cx', 'cx'],
      ['cy', 'cy'],
      ['r', 'r'],
      ['rx', 'rx'],
      ['ry', 'ry'],
      ['dx', 'dx'],
      ['dy', 'dy'],
      ['fx', 'fx'],
      ['fy', 'fy'],
      ['fr', 'fr'],
      ['d', 'd'],
      ['points', 'points'],
      ['pathlength', 'pathLength'],
      ['offset', 'offset'],
      ['gradientunits', 'gradientUnits'],
      ['gradienttransform', 'gradientTransform'],
      ['spreadmethod', 'spreadMethod'],
      ['patternunits', 'patternUnits'],
      ['maskunits', 'maskUnits'],
      ['maskcontentunits', 'maskContentUnits'],
      ['clippathunits', 'clipPathUnits'],
      ['fill', 'fill'],
      ['fill-opacity', 'fill-opacity'],
      ['fill-rule', 'fill-rule'],
      ['stroke', 'stroke'],
      ['stroke-width', 'stroke-width'],
      ['stroke-linecap', 'stroke-linecap'],
      ['stroke-linejoin', 'stroke-linejoin'],
      ['stroke-dasharray', 'stroke-dasharray'],
      ['stroke-dashoffset', 'stroke-dashoffset'],
      ['stroke-opacity', 'stroke-opacity'],
      ['stroke-miterlimit', 'stroke-miterlimit'],
      ['opacity', 'opacity'],
      ['color', 'color'],
      ['stop-color', 'stop-color'],
      ['stop-opacity', 'stop-opacity'],
      ['clip-path', 'clip-path'],
      ['clip-rule', 'clip-rule'],
      ['mask', 'mask'],
      ['vector-effect', 'vector-effect'],
      ['paint-order', 'paint-order'],
      ['shape-rendering', 'shape-rendering'],
      ['display', 'display'],
      ['visibility', 'visibility'],
      ['overflow', 'overflow'],
      ['transform', 'transform'],
      ['transform-origin', 'transform-origin'],
      ['style', 'style'],
      ['id', 'id'],
      ['class', 'class'],
      ['role', 'role'],
      ['aria-hidden', 'aria-hidden'],
      ['aria-label', 'aria-label'],
      ['focusable', 'focusable'],
      ['href', 'href'],
      ['xlink:href', 'xlink:href']
    ]);

    const EXTRA_TEXT_ATTRS = new Map([
      ['font-family', 'font-family'],
      ['font-size', 'font-size'],
      ['font-weight', 'font-weight'],
      ['font-style', 'font-style'],
      ['text-anchor', 'text-anchor'],
      ['dominant-baseline', 'dominant-baseline'],
      ['letter-spacing', 'letter-spacing'],
      ['text-decoration', 'text-decoration']
    ]);

    const SAFE_FRAGMENT_ID_RE = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
    const SAFE_LOCAL_URL_RE = /^url\(\s*#[A-Za-z_][A-Za-z0-9_.:-]*\s*\)$/i;

    function decodeXmlEntities(raw) {
      return String(raw || '').replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, (_m, ent) => {
        if (ent[0] === '#') {
          const code = ent[1] === 'x' || ent[1] === 'X'
            ? Number.parseInt(ent.slice(2), 16)
            : Number.parseInt(ent.slice(1), 10);
          if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
          if (code === 0) return '';
          try {
            return String.fromCodePoint(code);
          } catch {
            return '';
          }
        }
        switch (ent) {
          case 'lt': return '<';
          case 'gt': return '>';
          case 'amp': return '&';
          case 'quot': return '"';
          case 'apos': return "'";
          default: return '';
        }
      });
    }

    function escapeXmlAttr(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function escapeXmlText(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function normalizeCssForInspection(rawStyle) {
      let s = String(rawStyle || '').replace(/[\u0000-\u001f\u007f]/g, '');
      // 剥离 CSS 注释并展开 CSS 转义（防止 u\72l( / \6a avascript: 绕过）
      let prev;
      do {
        prev = s;
        s = s.replace(/\/\*[\s\S]*?\*\//g, '');
      } while (s !== prev);
      s = s.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g, (_m, hex, ch) => {
        if (hex) {
          const code = Number.parseInt(hex, 16);
          if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
            try { return String.fromCodePoint(code); } catch { return ''; }
          }
          return '';
        }
        return ch || '';
      });
      return s;
    }

    function isStyleSafe(rawStyle) {
      const raw = String(rawStyle || '');
      if (/url\s*\(/i.test(raw)) return false;
      const normalized = normalizeCssForInspection(raw);
      if (/url\s*\(|expression\s*\(|@import|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:/i.test(normalized)) {
        return false;
      }
      return true;
    }

    function isPaintOrRefAttrSafe(attrLower, val) {
      const trimmed = String(val || '').trim();
      if (attrLower === 'href' || attrLower === 'xlink:href') {
        return SAFE_FRAGMENT_ID_RE.test(trimmed);
      }
      if (attrLower === 'xmlns') {
        return trimmed === SVG_NS;
      }
      if (attrLower === 'xmlns:xlink') {
        return trimmed === XLINK_NS;
      }
      if (attrLower === 'fill' || attrLower === 'stroke' || attrLower === 'clip-path' || attrLower === 'mask') {
        const cleaned = normalizeCssForInspection(trimmed);
        if (/url\s*\(/i.test(cleaned) || /url\s*\(/i.test(trimmed)) {
          return SAFE_LOCAL_URL_RE.test(cleaned.trim());
        }
        if (/javascript\s*:|vbscript\s*:|expression\s*\(/i.test(cleaned)) {
          return false;
        }
      }
      return true;
    }

    // 严格 XML 解析器（在无 DOMParser 的 Node 单测环境下作兜底，同样在单次实体解码后走白名单校验）
    function parseXmlFallback(raw) {
      const src = String(raw || '').trim();
      if (!src || /<!(?:DOCTYPE|ENTITY|\[CDATA\[)|<\?(?!xml\s)/i.test(src)) {
        return null;
      }
      let pos = 0;
      const len = src.length;
      if (src.startsWith('<?xml')) {
        const endDecl = src.indexOf('?>', 5);
        if (endDecl < 0) return null;
        pos = endDecl + 2;
      }
      while (pos < len && /\s/.test(src[pos])) pos++;
      if (src[pos] !== '<') return null;

      const rootHolder = { tagName: '#root', attrs: [], children: [] };
      const stack = [rootHolder];

      while (pos < len) {
        const lt = src.indexOf('<', pos);
        if (lt < 0) {
          const tail = src.slice(pos);
          if (tail.trim()) return null;
          break;
        }
        if (lt > pos) {
          const textVal = decodeXmlEntities(src.slice(pos, lt));
          if (stack.length === 1) {
            if (textVal.trim()) return null;
          } else {
            stack[stack.length - 1].children.push({ type: 'text', text: textVal });
          }
        }
        if (src.startsWith('<!--', lt)) {
          const endComment = src.indexOf('-->', lt + 4);
          if (endComment < 0) return null;
          pos = endComment + 3;
          continue;
        }
        if (src.startsWith('</', lt)) {
          const gt = src.indexOf('>', lt + 2);
          if (gt < 0) return null;
          const closeName = src.slice(lt + 2, gt).trim().toLowerCase();
          if (stack.length <= 1) return null;
          const top = stack.pop();
          if (top.tagName.toLowerCase() !== closeName) return null;
          pos = gt + 1;
          continue;
        }
        // 解析开始标签与属性
        let cur = lt + 1;
        while (cur < len && !/[\s/>]/.test(src[cur])) cur++;
        const rawTag = src.slice(lt + 1, cur);
        if (!rawTag || !/^[A-Za-z_][A-Za-z0-9:_-]*$/.test(rawTag)) return null;

        const attrs = [];
        let selfClosing = false;
        while (cur < len) {
          while (cur < len && /\s/.test(src[cur])) cur++;
          if (cur >= len) return null;
          if (src[cur] === '/' && src[cur + 1] === '>') {
            selfClosing = true;
            cur += 2;
            break;
          }
          if (src[cur] === '>') {
            cur += 1;
            break;
          }
          const nameStart = cur;
          while (cur < len && !/[\s=/>]/.test(src[cur])) cur++;
          const attrName = src.slice(nameStart, cur);
          if (!attrName || !/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(attrName)) return null;
          while (cur < len && /\s/.test(src[cur])) cur++;
          let attrVal = '';
          if (src[cur] === '=') {
            cur++;
            while (cur < len && /\s/.test(src[cur])) cur++;
            if (cur >= len) return null;
            const quote = src[cur];
            if (quote === '"' || quote === "'") {
              cur++;
              const valStart = cur;
              const endQ = src.indexOf(quote, cur);
              if (endQ < 0) return null;
              attrVal = decodeXmlEntities(src.slice(valStart, endQ));
              cur = endQ + 1;
            } else {
              const valStart = cur;
              while (cur < len && !/[\s/>]/.test(src[cur])) cur++;
              attrVal = decodeXmlEntities(src.slice(valStart, cur));
            }
          }
          attrs.push({ name: attrName, value: attrVal });
        }

        const node = { type: 'element', tagName: rawTag, attrs, children: [] };
        stack[stack.length - 1].children.push(node);
        if (!selfClosing) {
          stack.push(node);
        }
        pos = cur;
      }

      if (stack.length !== 1 || rootHolder.children.length !== 1) return null;
      return rootHolder.children[0];
    }

    function parseSvgInput(raw, doc) {
      if (typeof raw !== 'string') return null;
      const trimmed = raw.trim();
      if (!trimmed || !/^<(?:svg\b|\?xml\b)/i.test(trimmed)) return null;

      const ParserCtor = doc?.defaultView?.DOMParser || (typeof globalThis.DOMParser === 'function' ? globalThis.DOMParser : null);
      if (typeof ParserCtor === 'function') {
        try {
          const parser = new ParserCtor();
          const parsed = parser.parseFromString(trimmed, 'image/svg+xml');
          if (!parsed || !parsed.documentElement) return null;
          const rootEl = parsed.documentElement;
          const parserErrors = typeof parsed.getElementsByTagName === 'function'
            ? parsed.getElementsByTagName('parsererror')
            : [];
          if (parserErrors && parserErrors.length > 0) return null;
          if (String(rootEl.localName || rootEl.tagName || '').toLowerCase() !== 'svg') return null;
          if (rootEl.namespaceURI && rootEl.namespaceURI !== SVG_NS) return null;
          return { kind: 'dom', root: rootEl };
        } catch {
          return null;
        }
      }

      const astRoot = parseXmlFallback(trimmed);
      if (!astRoot || String(astRoot.tagName || '').toLowerCase() !== 'svg') return null;
      return { kind: 'ast', root: astRoot };
    }

    function resolveAllowedTags(options) {
      if (!options?.allowTextElements) return DEFAULT_ELEMENT_WHITELIST;
      const merged = new Map(DEFAULT_ELEMENT_WHITELIST);
      for (const [k, v] of EXTRA_TEXT_ELEMENTS.entries()) merged.set(k, v);
      return merged;
    }

    function resolveAllowedAttrs(options) {
      if (!options?.allowTextElements && !options?.allowDataAttrs) return SVG_ATTR_WHITELIST;
      const merged = new Map(SVG_ATTR_WHITELIST);
      if (options.allowTextElements) {
        for (const [k, v] of EXTRA_TEXT_ATTRS.entries()) merged.set(k, v);
      }
      return merged;
    }

    function sanitizeNodeToAst(node, isDom, allowedTags, allowedAttrs, options) {
      if (!node) return null;
      const rawTag = isDom
        ? String(node.localName || node.tagName || '')
        : String(node.tagName || '');
      const tagLower = rawTag.toLowerCase();
      const canonicalTag = allowedTags.get(tagLower);
      if (!canonicalTag) return null;

      const cleanAttrs = [];
      const seenAttrs = new Set();
      const rawAttrs = isDom ? Array.from(node.attributes || []) : (node.attrs || []);

      for (const attr of rawAttrs) {
        const rawName = String(attr?.name || '');
        const attrLower = rawName.toLowerCase();
        const localLower = String(attr?.localName || rawName.split(':').pop() || '').toLowerCase();
        const val = String(attr?.value ?? '');

        // 一律拒绝所有事件处理器属性
        if (attrLower.startsWith('on') || localLower.startsWith('on')) {
          return null;
        }

        // 检查 xlink/href（含任意命名空间前缀的 href）
        if (attrLower === 'href' || attrLower === 'xlink:href' || localLower === 'href') {
          const canonicalHref = attrLower === 'xlink:href' ? 'xlink:href' : 'href';
          if (!isPaintOrRefAttrSafe(canonicalHref, val)) {
            return null;
          }
          if (!seenAttrs.has(canonicalHref)) {
            seenAttrs.add(canonicalHref);
            cleanAttrs.push({ name: canonicalHref, value: val.trim() });
          }
          continue;
        }

        if (attrLower === 'style') {
          if (!isStyleSafe(val)) return null;
          if (!seenAttrs.has('style')) {
            seenAttrs.add('style');
            cleanAttrs.push({ name: 'style', value: val });
          }
          continue;
        }

        if (options?.allowDataAttrs && /^data-[a-z0-9_-]+$/i.test(rawName)) {
          if (!seenAttrs.has(attrLower)) {
            seenAttrs.add(attrLower);
            cleanAttrs.push({ name: attrLower, value: val });
          }
          continue;
        }

        const canonicalAttr = allowedAttrs.get(attrLower);
        if (!canonicalAttr) {
          continue;
        }

        if (!isPaintOrRefAttrSafe(attrLower, val)) {
          return null;
        }

        if (!seenAttrs.has(canonicalAttr)) {
          seenAttrs.add(canonicalAttr);
          cleanAttrs.push({ name: canonicalAttr, value: val });
        }
      }

      const cleanChildren = [];
      const rawChildren = isDom ? Array.from(node.childNodes || []) : (node.children || []);
      const canHoldText = tagLower === 'title' || (options?.allowTextElements && (tagLower === 'text' || tagLower === 'tspan'));

      for (const child of rawChildren) {
        if (isDom) {
          if (child.nodeType === 1) {
            const sub = sanitizeNodeToAst(child, true, allowedTags, allowedAttrs, options);
            if (!sub) return null;
            cleanChildren.push(sub);
          } else if (child.nodeType === 3 || child.nodeType === 4) {
            if (child.nodeType === 4) return null; // 拒绝 CDATA
            const txt = String(child.nodeValue || '');
            if (canHoldText && txt) {
              cleanChildren.push({ type: 'text', text: txt });
            }
          } else if (child.nodeType === 7) {
            return null; // 拒绝 ProcessingInstruction
          }
        } else {
          if (child.type === 'element') {
            const sub = sanitizeNodeToAst(child, false, allowedTags, allowedAttrs, options);
            if (!sub) return null;
            cleanChildren.push(sub);
          } else if (child.type === 'text') {
            const txt = String(child.text || '');
            if (canHoldText && txt) {
              cleanChildren.push({ type: 'text', text: txt });
            }
          }
        }
      }

      return {
        type: 'element',
        tagName: canonicalTag,
        attrs: cleanAttrs,
        children: cleanChildren
      };
    }

    function serializeAst(node) {
      if (!node) return '';
      if (node.type === 'text') return escapeXmlText(node.text);
      const attrsStr = node.attrs.length
        ? ' ' + node.attrs.map((a) => `${a.name}="${escapeXmlAttr(a.value)}"`).join(' ')
        : '';
      if (node.children.length === 0 && VOID_OR_SHAPE_TAGS.has(node.tagName)) {
        return `<${node.tagName}${attrsStr}/>`;
      }
      const inner = node.children.map((c) => serializeAst(c)).join('');
      return `<${node.tagName}${attrsStr}>${inner}</${node.tagName}>`;
    }

    function buildDomFromAst(astNode, doc) {
      if (!astNode || !doc) return null;
      if (astNode.type === 'text') {
        if (typeof doc.createTextNode === 'function') {
          return doc.createTextNode(astNode.text);
        }
        return null;
      }
      const el = typeof doc.createElementNS === 'function'
        ? doc.createElementNS(SVG_NS, astNode.tagName)
        : (typeof doc.createElement === 'function' ? doc.createElement(astNode.tagName) : null);
      if (!el) return null;

      for (const attr of astNode.attrs) {
        if (attr.name === 'xmlns' || attr.name === 'xmlns:xlink') {
          // createElementNS 已建立 SVG 命名空间；若无 createElementNS 则保留属性
          if (typeof doc.createElementNS !== 'function' || attr.name === 'xmlns') {
            try { el.setAttribute(attr.name, attr.value); } catch {}
          }
          continue;
        }
        if (attr.name === 'xlink:href' && typeof el.setAttributeNS === 'function') {
          try { el.setAttributeNS(XLINK_NS, 'xlink:href', attr.value); } catch {
            el.setAttribute(attr.name, attr.value);
          }
          continue;
        }
        el.setAttribute(attr.name, attr.value);
      }

      for (const ch of astNode.children) {
        if (ch.type === 'text') {
          if (typeof doc.createTextNode === 'function') {
            el.appendChild(doc.createTextNode(ch.text));
          } else {
            el.textContent = (el.textContent || '') + ch.text;
          }
        } else {
          const childEl = buildDomFromAst(ch, doc);
          if (childEl) el.appendChild(childEl);
        }
      }
      return el;
    }

    function parseAndSanitizeAst(raw, doc, options = {}) {
      const parsed = parseSvgInput(raw, doc);
      if (!parsed) return null;
      const allowedTags = resolveAllowedTags(options);
      const allowedAttrs = resolveAllowedAttrs(options);
      return sanitizeNodeToAst(parsed.root, parsed.kind === 'dom', allowedTags, allowedAttrs, options);
    }

    function sanitizeSvgMarkup(raw, options = {}) {
      const ast = parseAndSanitizeAst(raw, options.doc || null, options);
      if (!ast) return '';
      return serializeAst(ast);
    }

    function buildSafeSvgElement(raw, doc, options = {}) {
      const targetDoc = doc || globalThis.document;
      if (!targetDoc) return null;
      const ast = parseAndSanitizeAst(raw, targetDoc, options);
      if (!ast) return null;
      return buildDomFromAst(ast, targetDoc);
    }

    function mountSafeSvg(containerEl, raw, doc, options = {}) {
      if (!containerEl) return false;
      const targetDoc = doc || containerEl.ownerDocument || globalThis.document;
      containerEl.textContent = '';
      if (Array.isArray(containerEl.children)) containerEl.children.length = 0;
      const svgEl = buildSafeSvgElement(raw, targetDoc, options);
      if (!svgEl) return false;
      containerEl.appendChild(svgEl);
      return true;
    }

    return {
      sanitizeSvgMarkup,
      buildSafeSvgElement,
      mountSafeSvg
    };
  }

  const api = createSvgSanitizer();
  api.createSvgSanitizer = createSvgSanitizer;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.__AGYSvgSanitizer = api;
  }
})(globalThis);
