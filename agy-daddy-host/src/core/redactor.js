// @ts-check
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  } else if (root && typeof root === 'object') {
    root.__AGY_REDACTOR__ = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_PLACEHOLDER = '<REDACTED>';
  const DEFAULT_CUSTOM_RULE_TIMEOUT_MS = 25;
  const DEFAULT_CUSTOM_RULES_BUDGET_MS = 50;
  const DEFAULT_MAX_RULES_PER_SOURCE = 32;

  let nodeVm = null;
  try {
    if (typeof require === 'function') {
      nodeVm = require('node:vm');
    }
  } catch {}

  const CUSTOM_REGEX_VM_CONTEXT = nodeVm ? nodeVm.createContext(Object.create(null)) : null;
  const CUSTOM_REGEX_VM_SCRIPT = nodeVm
    ? new nodeVm.Script(`(function(){
      var re = new RegExp(__source, __flags);
      var out = [];
      var m;
      while ((m = re.exec(__text)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex += 1;
          continue;
        }
        var groups = [];
        for (var i = 0; i < m.length; i += 1) groups.push(m[i]);
        out.push({ index: m.index, groups: groups });
      }
      return out;
    })()`)
    : null;
  const NON_SECRET_LITERALS = new Set([
    'true',
    'false',
    'null',
    'undefined',
    'none',
    'nil',
    'nan',
    'empty',
    'string',
    'number',
    'boolean',
    'object',
    'array',
    'required',
    'optional',
    'default',
    'bearer',
    'basic'
  ]);

  const SENSITIVE_OBJECT_KEY_RE = /^(?:token|hostToken|csrfToken|secret|password|passwd|tunnelToken|authorization|cookie|deviceKey|device_key|appToken|botToken|apiKey|api_key|privateKey|private_key|accessKey|access_key|secretKey|secret_key|clientSecret|client_secret|githubToken|npmAuthToken)$/i;

  function isAlreadyRedactedValue(val) {
    const s = String(val || '').trim();
    if (!s) return true;
    if (/^<(?:REDACTED|HOME|USER)(?:[:_][^>]*)?>$/i.test(s)) return true;
    if (s.startsWith('<REDACTED') || s.startsWith('[REDACTED')) return true;
    if (/^\*{3,}$/.test(s)) return true;
    if (/^\{\{[^}]+\}\}$/.test(s) || /^\$\{[^}]+\}$/.test(s) || /^\$[A-Z_][A-Z0-9_]*$/.test(s)) return true;
    return false;
  }

  function fnv1aHex(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= (c + i) & 0xff;
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  function makePreview(raw) {
    const s = String(raw || '');
    if (s.length <= 8) return '***';
    return `${s.slice(0, 3)}***${s.slice(-3)}`;
  }

  function formatMaskValue(raw, rule, options = {}) {
    if (typeof options.replacement === 'function') {
      return String(options.replacement(rule, raw));
    }
    if (typeof options.replacement === 'string') {
      return options.replacement;
    }
    const mode = options.mode || 'placeholder';
    if (mode === 'typed') {
      return `<REDACTED:${rule.type || rule.id}>`;
    }
    if (mode === 'mask') {
      return '***';
    }
    if (mode === 'partial') {
      if (raw.length <= 6) return '***';
      const keep = raw.length >= 16 ? 4 : 2;
      return `${raw.slice(0, keep)}***${raw.slice(-keep)}`;
    }
    if (mode === 'hash') {
      return `<REDACTED:fp_${fnv1aHex(raw).slice(0, 10)}>`;
    }
    return options.placeholder || rule.placeholder || DEFAULT_PLACEHOLDER;
  }

  const BUILTIN_REDACTION_RULES = Object.freeze([
    {
      id: 'private_key_block',
      type: 'private_key',
      category: 'secret',
      confidence: 'high',
      score: 0.99,
      description: 'PEM/OpenSSH/PKCS#8 私钥块',
      requiresSubstring: 'PRIVATE KEY-----',
      pattern: /-----BEGIN (?:[A-Z0-9 ]{0,32} )?PRIVATE KEY-----[\s\S]{1,16384}?-----END (?:[A-Z0-9 ]{0,32} )?PRIVATE KEY-----/g
    },
    {
      id: 'anthropic_api_key',
      type: 'anthropic_api_key',
      category: 'secret',
      confidence: 'high',
      score: 0.99,
      description: 'Anthropic API Key (sk-ant-...)',
      requiresSubstring: 'sk-ant-',
      pattern: /\bsk-ant-(?:api\d{2}-|admin\d{2}-)?[A-Za-z0-9_-]{20,}\b/g
    },
    {
      id: 'openai_api_key',
      type: 'openai_api_key',
      category: 'secret',
      confidence: 'high',
      score: 0.98,
      description: 'OpenAI API Key (sk-proj- / sk-svcacct- / sk-...)',
      requiresSubstring: 'sk-',
      pattern: /\bsk-(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|(?!ant-)[A-Za-z0-9]{20,})\b/g
    },
    {
      id: 'google_api_key',
      type: 'google_api_key',
      category: 'secret',
      confidence: 'high',
      score: 0.97,
      description: 'Google / Gemini API Key (AIza...)',
      requiresSubstring: 'AIza',
      pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g
    },
    {
      id: 'github_token',
      type: 'github_token',
      category: 'secret',
      confidence: 'high',
      score: 0.98,
      description: 'GitHub Personal Access / Fine-Grained Token (ghp_/gho_/github_pat_...)',
      pattern: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/g
    },
    {
      id: 'aws_access_key',
      type: 'aws_access_key',
      category: 'secret',
      confidence: 'high',
      score: 0.96,
      description: 'AWS Access Key ID (AKIA/ASIA/...)',
      pattern: /\b(?:A3T[A-Z0-9]|AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}\b/g
    },
    {
      id: 'jwt',
      type: 'jwt',
      category: 'secret',
      confidence: 'high',
      score: 0.94,
      description: 'JSON Web Token (eyJ...eyJ...sig)',
      requiresSubstring: 'eyJ',
      pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g
    },
    {
      id: 'telegram_bot_token',
      type: 'telegram_bot_token',
      category: 'secret',
      confidence: 'high',
      score: 0.96,
      description: 'Telegram Bot API Token (bot123456:ABC...)',
      requiresSubstring: 'bot',
      pattern: /\bbot(\d{5,}:[A-Za-z0-9_-]{16,})\b/g,
      redactGroup: 1
    },
    {
      id: 'url_credentials',
      type: 'url_credentials',
      category: 'secret',
      confidence: 'high',
      score: 0.95,
      description: 'URL userinfo 凭证 (https://user:pass@host 或 https://token@host)',
      requiresSubstring: '://',
      pattern: /\bhttps?:\/\/([^:\s/@]+(?::[^@\s/@]+)?)@/gi,
      redactGroup: 1,
      validator(matched) {
        return !isAlreadyRedactedValue(matched) && !matched.startsWith('***') && matched !== '***';
      }
    },
    {
      id: 'url_query_secret',
      type: 'url_query_secret',
      category: 'secret',
      confidence: 'high',
      score: 0.93,
      description: 'URL Query 敏感参数 (token/api_key/secret/password=...)',
      requiresSubstring: '=',
      pattern: /[?&](?:token|t|access_token|auth|api_key|apikey|key|secret|password|bot_token|client_secret)=([^&\s#"']+)/gi,
      redactGroup: 1,
      validator(matched) {
        return !isAlreadyRedactedValue(matched);
      }
    },
    {
      id: 'bearer_token',
      type: 'bearer_token',
      category: 'secret',
      confidence: 'high',
      score: 0.92,
      description: 'HTTP Bearer Token',
      pattern: /\bBearer\s+([A-Za-z0-9._~+/=-]{8,})/gi,
      redactGroup: 1,
      validator(matched) {
        return !isAlreadyRedactedValue(matched) && !NON_SECRET_LITERALS.has(String(matched).toLowerCase());
      }
    },
    {
      id: 'generic_secret_assignment',
      type: 'generic_secret_assignment',
      category: 'secret',
      confidence: 'medium',
      score: 0.78,
      description: '通用 key=/token=/secret=/password= 赋值或敏感请求头',
      pattern: /\b((?:[\w-]*?(?:token|api[_-]?key|apikey|device[_-]?key|secret|password|passwd|access[_-]?key|client[_-]?secret|authorization|x-gotify-key|x-agy-signature))|key)\s*(?:=|:)\s*(?:Bearer\s+)?("([^"\r\n]+)"|'([^'\r\n]+)'|([^\s,&;}"'\r\n]+))/gi,
      resolveSpan(match) {
        const keyName = String(match[1] || '').toLowerCase();
        let val = '';
        let offsetInMatch = -1;
        if (match[3] !== undefined) {
          val = match[3];
          offsetInMatch = match[0].indexOf(`"${val}"`) + 1;
        } else if (match[4] !== undefined) {
          val = match[4];
          offsetInMatch = match[0].indexOf(`'${val}'`) + 1;
        } else if (match[5] !== undefined) {
          val = match[5];
          offsetInMatch = match[0].lastIndexOf(val);
        }
        if (!val || offsetInMatch < 0) return null;
        if (isAlreadyRedactedValue(val)) return null;
        if (/^(?:\$\{[A-Za-z0-9_.:-]+\}?|\{\{[A-Za-z0-9_.:-]+\}\}?)$/.test(val)) return null;
        const lowerVal = val.toLowerCase();
        if (NON_SECRET_LITERALS.has(lowerVal)) return null;
        if (/^https?:\/\/[^@]+$/i.test(val) && !/[?&](?:token|key|secret|auth|password)=/i.test(val)) {
          return null;
        }
        if (keyName === 'key') {
          if (val.length < 8) return null;
          if (/^[a-z_]+$/.test(val) && val.length < 12) return null;
        } else if (val.length < 4) {
          return null;
        }
        const start = match.index + offsetInMatch;
        return { start, end: start + val.length, matchedText: val };
      }
    },
    {
      id: 'pii_email',
      type: 'pii_email',
      category: 'pii',
      confidence: 'medium',
      score: 0.85,
      description: '电子邮箱地址（可选 PII）',
      requiresSubstring: '@',
      pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
    },
    {
      id: 'pii_phone',
      type: 'pii_phone',
      category: 'pii',
      confidence: 'medium',
      score: 0.75,
      description: '手机号 / 国际电话号码（可选 PII）',
      pattern: /(?<![A-Za-z0-9_-])(?:\+86[-\s]?1[3-9]\d{9}|1[3-9]\d{9}|\+(?!86)[1-9]\d{0,2}[-\s]?(?:\(\d{2,4}\)|\d{2,4})[-\s]?\d{3,4}[-\s]?\d{3,4})(?!\d)/g
    }
  ]);

  const BUILTIN_RULE_SAMPLES = Object.freeze({
    private_key_block: {
      hits: [
        '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCtest\n-----END PRIVATE KEY-----',
        '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmU=\n-----END OPENSSH PRIVATE KEY-----'
      ],
      nonHits: [
        '-----BEGIN CERTIFICATE-----\nMIIDXTCCAkWgAwIBAgIJAL\n-----END CERTIFICATE-----',
        'PRIVATE KEY----- missing header and footer'
      ]
    },
    anthropic_api_key: {
      hits: [
        'ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'
      ],
      nonHits: [
        'sk-ant-short',
        'sk-ant-api03-12345'
      ]
    },
    openai_api_key: {
      hits: [
        'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789',
        'sk-AbCdEfGhIjKlMnOpQrStUvWxYz123456'
      ],
      nonHits: [
        'sk-short-key',
        'task-abcdefghijklmnopqrstuvwxyz012345'
      ]
    },
    google_api_key: {
      hits: [
        'GEMINI_KEY=AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGew1x'
      ],
      nonHits: [
        'AIzaShortKey123',
        'myAIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGew1x'
      ]
    },
    github_token: {
      hits: [
        'ghp_0123456789abcdefghijklmnopqrstuvwxyz',
        'github_pat_11ABCDEFG0123456789_abcdefghijklmnop'
      ],
      nonHits: [
        'ghp_tooShort123',
        'github_path_helper_function_name'
      ]
    },
    aws_access_key: {
      hits: [
        'aws_key=AKIAIOSFODNN7EXAMPLE',
        'ASIA1234567890ABCDEF'
      ],
      nonHits: [
        'akiaiosfodnn7example',
        'AKIA12345'
      ]
    },
    jwt: {
      hits: [
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFneURhZGR5In0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
      ],
      nonHits: [
        'eyJhbGciOiJIUzI1NiJ9.notpayload',
        'version.123456789.alpha12345'
      ]
    },
    telegram_bot_token: {
      hits: [
        'https://api.telegram.org/bot123456789:ABCdefGHIjklMNOpqrSTUvwxYZ/sendMessage',
        'bot99887766:SECRET_ERR_TOKEN_LEAK_GUARD'
      ],
      nonHits: [
        'bot123:short',
        'telegram bot status: ok'
      ]
    },
    url_credentials: {
      hits: [
        'https://alice:s3cr3tPass@proxy.example.com:8443/path',
        'https://my-pat-token@git.example.com/org/repo.git'
      ],
      nonHits: [
        'https://proxy.example.com:8443/path',
        'https://***@proxy.example.com:8443/path'
      ]
    },
    url_query_secret: {
      hits: [
        'https://hook.example.com/notify?token=abc123456&room=general',
        'https://api.example.com/v1?api_key=my_secret_value_99'
      ],
      nonHits: [
        'https://api.example.com/v1?page=2&sort=asc',
        'https://hook.example.com/notify?token=<REDACTED>'
      ]
    },
    bearer_token: {
      hits: [
        'Authorization: Bearer tok_live_0123456789abcdef'
      ],
      nonHits: [
        'Authorization: Bearer <REDACTED>',
        'Bearer short'
      ]
    },
    generic_secret_assignment: {
      hits: [
        'api_key="my-secret-value-1234"',
        'token=renderer-secret-value',
        'X-Gotify-Key: gotify-app-token-99'
      ],
      nonHits: [
        'token=true',
        'key=id',
        'keyboard=mechanical_01',
        'token=${GITHUB_TOKEN}'
      ]
    },
    pii_email: {
      hits: [
        'contact alice.dev@example.com for support'
      ],
      nonHits: [
        'ping @alice in chat',
        'user@localhost'
      ]
    },
    pii_phone: {
      hits: [
        'phone: 13812345678',
        'intl: +1-415-555-0199'
      ],
      nonHits: [
        'timestamp 1701234567890',
        'http://127.0.0.1:18999'
      ]
    }
  });

  function isRegExpLike(val) {
    return Boolean(
      val &&
      typeof val === 'object' &&
      typeof val.source === 'string' &&
      typeof val.flags === 'string' &&
      typeof val.exec === 'function'
    );
  }

  const BUILTIN_RULE_IDS = new Set(BUILTIN_REDACTION_RULES.map((r) => r.id));

  function hasUnsafeNestedQuantifier(source) {
    if (/\\[1-9]/.test(source)) return true;
    const stack = [];
    let inCharClass = false;
    let prevAtomWasUnbounded = false;
    let unboundedQuantifierCount = 0;

    const parseBraceQuantifier = (str, startIdx) => {
      const braceEnd = str.indexOf('}', startIdx + 1);
      if (braceEnd === -1) return null;
      const quantBody = str.slice(startIdx + 1, braceEnd);
      const m = /^(\d+)(?:,(\d*))?$/.exec(quantBody);
      if (!m) return null;
      const min = Number(m[1]);
      const max = m[2] === undefined ? min : (m[2] === '' ? Infinity : Number(m[2]));
      const isLargeRange = min > 128 || (max !== Infinity && max > 128);
      return { min, max, endIdx: braceEnd, isRepeating: max > 1 || max === Infinity, isUnbounded: max === Infinity || (m[2] !== undefined && max > min), isLargeRange };
    };

    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === '\\') {
        i += 1;
        prevAtomWasUnbounded = false;
        continue;
      }
      if (inCharClass) {
        if (ch === ']') {
          inCharClass = false;
          prevAtomWasUnbounded = false;
        }
        continue;
      }
      if (ch === '[') {
        inCharClass = true;
        continue;
      }
      if (ch === '(') {
        stack.push({ hasQuantifier: false, hasAlternation: false, prevAtomWasUnbounded });
        prevAtomWasUnbounded = false;
        continue;
      }
      if (ch === '|' && stack.length > 0) {
        stack[stack.length - 1].hasAlternation = true;
        prevAtomWasUnbounded = false;
        continue;
      }
      if (ch === '|') {
        prevAtomWasUnbounded = false;
        continue;
      }
      if (ch === ')') {
        const frame = stack.pop();
        if (!frame) continue;
        const nextIdx = i + 1;
        let groupIsQuantified = false;
        let groupIsUnbounded = false;
        if (nextIdx < source.length) {
          const nextCh = source[nextIdx];
          if (nextCh === '+' || nextCh === '*') {
            groupIsQuantified = true;
            groupIsUnbounded = true;
          } else if (nextCh === '{') {
            const q = parseBraceQuantifier(source, nextIdx);
            if (q && q.isRepeating) {
              groupIsQuantified = true;
              groupIsUnbounded = q.isUnbounded;
            }
          }
        }
        if (groupIsQuantified && (frame.hasQuantifier || frame.hasAlternation)) {
          return true;
        }
        if (stack.length > 0 && (frame.hasQuantifier || groupIsQuantified)) {
          stack[stack.length - 1].hasQuantifier = true;
        }
        prevAtomWasUnbounded = groupIsUnbounded;
        continue;
      }
      if (ch === '+' || ch === '*') {
        if (prevAtomWasUnbounded) return true;
        unboundedQuantifierCount += 1;
        if (unboundedQuantifierCount > 6) return true;
        if (stack.length > 0) stack[stack.length - 1].hasQuantifier = true;
        prevAtomWasUnbounded = true;
        continue;
      }
      if (ch === '?') {
        // Lazy modifier (+? / *?) keeps previous unbounded state; optional (?) resets it
        continue;
      }
      if (ch === '{') {
        const q = parseBraceQuantifier(source, i);
        if (q) {
          if (q.isLargeRange) return true;
          if (q.isUnbounded) {
            if (prevAtomWasUnbounded) return true;
            unboundedQuantifierCount += 1;
            if (unboundedQuantifierCount > 6) return true;
            prevAtomWasUnbounded = true;
          } else {
            prevAtomWasUnbounded = false;
          }
          if (q.isRepeating && stack.length > 0) {
            stack[stack.length - 1].hasQuantifier = true;
          }
          i = q.endIdx;
          continue;
        }
      }
      // Check if current literal atom is immediately followed by an unbounded quantifier
      const nextCh = source[i + 1];
      if (nextCh === '+' || nextCh === '*' || (nextCh === '{' && parseBraceQuantifier(source, i + 1)?.isUnbounded)) {
        if (prevAtomWasUnbounded) return true;
      } else {
        prevAtomWasUnbounded = false;
      }
    }
    return false;
  }

  function compileRulePattern(rawPattern, flags, { skipSafetyCheck = false } = {}) {
    let source = '';
    let compiledFlags = '';
    if (rawPattern instanceof RegExp || isRegExpLike(rawPattern)) {
      source = rawPattern.source;
      compiledFlags = rawPattern.flags.includes('g') ? rawPattern.flags : `${rawPattern.flags}g`;
    } else if (typeof rawPattern === 'string' && rawPattern.length > 0) {
      source = rawPattern;
      const rawFlags = typeof flags === 'string' ? flags : 'g';
      const cleanFlags = Array.from(new Set(rawFlags.split('').filter((ch) => 'gimsu'.includes(ch)))).join('');
      compiledFlags = cleanFlags.includes('g') ? cleanFlags : `${cleanFlags}g`;
    } else {
      throw new Error('INVALID_REDACTION_RULE: pattern must be a RegExp or non-empty string');
    }
    if (!skipSafetyCheck) {
      if (source.length > 512) {
        throw new Error('INVALID_REDACTION_RULE: pattern exceeds 512 chars');
      }
      if (hasUnsafeNestedQuantifier(source)) {
        throw new Error('INVALID_REDACTION_RULE: unsafe regex pattern (nested quantifiers / ReDoS risk)');
      }
    }
    const compiled = new RegExp(source, compiledFlags);
    if (!skipSafetyCheck && compiled.test('')) {
      throw new Error('INVALID_REDACTION_RULE: pattern must not match empty string');
    }
    compiled.lastIndex = 0;
    return compiled;
  }

  function normalizeConfidence(rawConf, rawScore) {
    const valid = new Set(['high', 'medium', 'low']);
    const confidence = valid.has(rawConf) ? rawConf : 'medium';
    const defaultScore = confidence === 'high' ? 0.95 : (confidence === 'low' ? 0.5 : 0.78);
    const numScore = Number(rawScore);
    const score = Number.isFinite(numScore) && numScore >= 0 && numScore <= 1 ? numScore : defaultScore;
    return { confidence, score };
  }

  function validateRedactionRule(rawRule, options = {}) {
    if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) {
      throw new Error('INVALID_REDACTION_RULE: rule must be an object');
    }
    const id = typeof rawRule.id === 'string' ? rawRule.id.trim() : '';
    if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)) {
      throw new Error(`INVALID_REDACTION_RULE: invalid rule id "${String(rawRule.id || '')}"`);
    }
    const isBuiltinSource = Boolean(options?._internalBuiltin);
    const allowOverrideBuiltin = Boolean(options?.overrideBuiltins || rawRule.overrideBuiltins);
    if (!isBuiltinSource && BUILTIN_RULE_IDS.has(id) && !allowOverrideBuiltin) {
      throw new Error(`INVALID_REDACTION_RULE: rule id "${id}" conflicts with a built-in rule; pass overrideBuiltins: true to override explicitly`);
    }
    const compiledPattern = compileRulePattern(rawRule.pattern, rawRule.flags, { skipSafetyCheck: isBuiltinSource });
    const type = typeof rawRule.type === 'string' && rawRule.type.trim() ? rawRule.type.trim() : id;
    const category = rawRule.category === 'pii' || rawRule.category === 'custom' ? rawRule.category : 'secret';
    const { confidence, score } = normalizeConfidence(rawRule.confidence, rawRule.score);
    const redactGroup = Number.isInteger(rawRule.redactGroup) && rawRule.redactGroup >= 0 ? rawRule.redactGroup : 0;
    const safeSource = isBuiltinSource
      ? 'builtin'
      : (typeof rawRule.source === 'string' && rawRule.source.trim() && rawRule.source.trim() !== 'builtin'
        ? rawRule.source.trim()
        : 'custom');

    return {
      id,
      type,
      category,
      confidence,
      score,
      description: typeof rawRule.description === 'string' ? rawRule.description.trim() : '',
      requiresSubstring: typeof rawRule.requiresSubstring === 'string' ? rawRule.requiresSubstring : '',
      pattern: compiledPattern,
      redactGroup,
      placeholder: typeof rawRule.placeholder === 'string' && rawRule.placeholder ? rawRule.placeholder : DEFAULT_PLACEHOLDER,
      validator: typeof rawRule.validator === 'function' ? rawRule.validator : null,
      resolveSpan: typeof rawRule.resolveSpan === 'function' ? rawRule.resolveSpan : null,
      source: safeSource
    };
  }

  const COMPILED_BUILTIN_RULES = BUILTIN_REDACTION_RULES.map((r) => validateRedactionRule({ ...r, source: 'builtin' }, { _internalBuiltin: true }));
  const COMPILED_BUILTIN_RULE_SET = new WeakSet(COMPILED_BUILTIN_RULES);

  function resolveActiveRules(baseRules, options = {}) {
    const includePii = Boolean(options.includePii || options.pii || (Array.isArray(options.categories) && options.categories.includes('pii')));
    const disabled = new Set(Array.isArray(options.disabledRules) ? options.disabledRules.map(String) : []);
    const onlyCategories = Array.isArray(options.categories) && options.categories.length > 0
      ? new Set(options.categories.map(String))
      : null;

    const merged = new Map();
    if (!options.replaceBuiltins) {
      for (const r of baseRules) {
        merged.set(r.id, r);
      }
    }
    if (Array.isArray(options.rules)) {
      for (const raw of options.rules) {
        const compiled = validateRedactionRule({ ...raw, source: 'configured' });
        merged.set(compiled.id, compiled);
      }
    }

    const active = [];
    for (const rule of merged.values()) {
      if (disabled.has(rule.id)) continue;
      if (rule.category === 'pii' && !includePii) continue;
      if (onlyCategories && !onlyCategories.has(rule.category)) continue;
      active.push(rule);
    }
    return active;
  }

  function findGroupOffset(match, groupIndex) {
    if (!groupIndex || match[groupIndex] === undefined) {
      return { start: match.index, end: match.index + match[0].length, matchedText: match[0] };
    }
    const groupVal = match[groupIndex];
    if (!groupVal) return null;
    const relIdx = match[0].indexOf(groupVal);
    if (relIdx < 0) return null;
    const start = match.index + relIdx;
    return { start, end: start + groupVal.length, matchedText: groupVal };
  }

  function resolveOverlaps(candidates) {
    if (candidates.length <= 1) return candidates;
    candidates.sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      const lenDiff = (b.end - b.start) - (a.end - a.start);
      if (lenDiff !== 0) return lenDiff;
      return b.score - a.score;
    });
    const accepted = [];
    let lastEnd = -1;
    for (const item of candidates) {
      if (item.start >= lastEnd) {
        accepted.push(item);
        lastEnd = item.end;
      } else if (item.end > lastEnd && accepted.length > 0) {
        const prev = accepted[accepted.length - 1];
        if (item.start === prev.start && (item.score > prev.score || (item.score === prev.score && item.end > prev.end))) {
          accepted[accepted.length - 1] = item;
          lastEnd = item.end;
        }
      }
    }
    return accepted;
  }

  function execCustomRuleWithTimeout(rule, text, timeoutMs) {
    if (rule._disabledByTimeout) return [];
    if (!CUSTOM_REGEX_VM_SCRIPT || !CUSTOM_REGEX_VM_CONTEXT) {
      const re = new RegExp(rule.pattern.source, rule.pattern.flags);
      const out = [];
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex += 1;
          continue;
        }
        out.push(m);
      }
      return out;
    }
    const ms = Math.max(5, Math.min(200, Number(timeoutMs) || DEFAULT_CUSTOM_RULE_TIMEOUT_MS));
    CUSTOM_REGEX_VM_CONTEXT.__source = rule.pattern.source;
    CUSTOM_REGEX_VM_CONTEXT.__flags = rule.pattern.flags;
    CUSTOM_REGEX_VM_CONTEXT.__text = text;
    try {
      const rawMatches = CUSTOM_REGEX_VM_SCRIPT.runInContext(CUSTOM_REGEX_VM_CONTEXT, { timeout: ms });
      return rawMatches.map((entry) => {
        const arr = entry.groups;
        arr.index = entry.index;
        arr.input = text;
        return arr;
      });
    } finally {
      CUSTOM_REGEX_VM_CONTEXT.__text = '';
    }
  }

  function detectWithRules(text, rules, options = {}) {
    if (typeof text !== 'string' || !text) return [];
    const candidates = [];
    const customRuleTimeoutMs = options.customRuleTimeoutMs || DEFAULT_CUSTOM_RULE_TIMEOUT_MS;
    const customRulesBudgetMs = Math.max(10, Number(options.customRulesBudgetMs) || DEFAULT_CUSTOM_RULES_BUDGET_MS);
    const onRuleTimeout = typeof options.onRuleTimeout === 'function' ? options.onRuleTimeout : null;
    const onBudgetExhausted = typeof options.onBudgetExhausted === 'function' ? options.onBudgetExhausted : null;
    let customElapsedMs = 0;
    let budgetExhaustedNotified = false;
    let skippedCustomCount = 0;

    for (const rule of rules) {
      if (rule._disabledByTimeout) continue;
      if (rule.requiresSubstring && !text.includes(rule.requiresSubstring)) {
        continue;
      }
      let rawMatches = [];
      if (!COMPILED_BUILTIN_RULE_SET.has(rule) && CUSTOM_REGEX_VM_SCRIPT) {
        if (customElapsedMs >= customRulesBudgetMs) {
          skippedCustomCount += 1;
          continue;
        }
        const remainingMs = Math.min(customRuleTimeoutMs, Math.max(5, Math.ceil(customRulesBudgetMs - customElapsedMs)));
        const tStart = Date.now();
        try {
          rawMatches = execCustomRuleWithTimeout(rule, text, remainingMs);
        } catch (err) {
          rule._disabledByTimeout = true;
          if (onRuleTimeout) {
            try { onRuleTimeout(rule, err); } catch {}
          }
          customElapsedMs += Math.max(1, Date.now() - tStart);
          continue;
        }
        customElapsedMs += Math.max(0, Date.now() - tStart);
      } else {
        const re = new RegExp(rule.pattern.source, rule.pattern.flags);
        let m;
        while ((m = re.exec(text)) !== null) {
          if (m[0].length === 0) {
            re.lastIndex += 1;
            continue;
          }
          rawMatches.push(m);
        }
      }

      for (const m of rawMatches) {
        const span = rule.resolveSpan
          ? rule.resolveSpan(m, text)
          : findGroupOffset(m, rule.redactGroup);
        if (!span || span.end <= span.start) continue;
        if (rule.validator && !rule.validator(span.matchedText, m, text)) {
          continue;
        }
        candidates.push({
          ruleId: rule.id,
          type: rule.type,
          category: rule.category,
          start: span.start,
          end: span.end,
          length: span.end - span.start,
          confidence: rule.confidence,
          score: rule.score,
          matchPreview: makePreview(span.matchedText),
          _rule: rule,
          _raw: span.matchedText
        });
      }
    }

    if (skippedCustomCount > 0 && !budgetExhaustedNotified && onBudgetExhausted) {
      budgetExhaustedNotified = true;
      try {
        onBudgetExhausted({
          elapsedMs: customElapsedMs,
          budgetMs: customRulesBudgetMs,
          skippedCount: skippedCustomCount
        });
      } catch {}
    }

    const extraSecrets = Array.isArray(options.extraSecrets) ? options.extraSecrets : [];
    const minExtraLen = Number.isInteger(options.minExtraSecretLength) && options.minExtraSecretLength > 0
      ? options.minExtraSecretLength
      : 6;
    for (const rawSec of extraSecrets) {
      if (typeof rawSec !== 'string') continue;
      const sec = rawSec.trim();
      if (sec.length < minExtraLen || isAlreadyRedactedValue(sec)) continue;
      let idx = text.indexOf(sec);
      while (idx !== -1) {
        const extraRule = {
          id: 'known_secret',
          type: 'known_secret',
          category: 'secret',
          confidence: 'high',
          score: 1.0,
          placeholder: DEFAULT_PLACEHOLDER
        };
        candidates.push({
          ruleId: extraRule.id,
          type: extraRule.type,
          category: extraRule.category,
          start: idx,
          end: idx + sec.length,
          length: sec.length,
          confidence: extraRule.confidence,
          score: extraRule.score,
          matchPreview: makePreview(sec),
          _rule: extraRule,
          _raw: sec
        });
        idx = text.indexOf(sec, idx + sec.length);
      }
    }

    return resolveOverlaps(candidates);
  }

  function createRedactor(initOptions = {}) {
    const registeredRules = new Map();
    if (Array.isArray(initOptions.rules)) {
      for (const raw of initOptions.rules) {
        const compiled = validateRedactionRule({ ...raw, source: raw?.source || 'configured' });
        registeredRules.set(compiled.id, compiled);
      }
    }

    const baseDefaultOptions = {
      includePii: Boolean(initOptions.includePii),
      mode: initOptions.mode || 'placeholder',
      placeholder: initOptions.placeholder || DEFAULT_PLACEHOLDER,
      replaceBuiltins: Boolean(initOptions.replaceBuiltins),
      customRuleTimeoutMs: initOptions.customRuleTimeoutMs || DEFAULT_CUSTOM_RULE_TIMEOUT_MS,
      customRulesBudgetMs: initOptions.customRulesBudgetMs || DEFAULT_CUSTOM_RULES_BUDGET_MS,
      maxRulesPerSource: Math.max(1, Number(initOptions.maxRulesPerSource) || DEFAULT_MAX_RULES_PER_SOURCE),
      onRuleTimeout: typeof initOptions.onRuleTimeout === 'function' ? initOptions.onRuleTimeout : null,
      onBudgetExhausted: typeof initOptions.onBudgetExhausted === 'function' ? initOptions.onBudgetExhausted : null,
      disabledRules: Array.isArray(initOptions.disabledRules) ? [...initOptions.disabledRules] : []
    };

    function getCombinedBaseRules() {
      const list = baseDefaultOptions.replaceBuiltins ? [] : [...COMPILED_BUILTIN_RULES];
      const byId = new Map(list.map((r) => [r.id, r]));
      for (const [id, r] of registeredRules) {
        byId.set(id, r);
      }
      return Array.from(byId.values());
    }

    /**
     * @param {Record<string, any>} [callOptions]
     * @returns {Record<string, any>}
     */
    function mergeOpts(callOptions = {}) {
      return {
        ...baseDefaultOptions,
        ...(callOptions && typeof callOptions === 'object' ? callOptions : {}),
        disabledRules: [
          ...baseDefaultOptions.disabledRules,
          ...(Array.isArray(callOptions?.disabledRules) ? callOptions.disabledRules : [])
        ]
      };
    }

    function detect(text, options = {}) {
      if (typeof text !== 'string' || !text) return [];
      const merged = mergeOpts(options);
      const rules = resolveActiveRules(getCombinedBaseRules(), merged);
      return detectWithRules(text, rules, merged).map(({ _rule, _raw, ...pub }) => pub);
    }

    function redact(text, options = {}) {
      if (text === null || text === undefined) return '';
      const str = typeof text === 'string' ? text : String(text);
      if (!str) return '';
      const merged = mergeOpts(options);
      const rules = resolveActiveRules(getCombinedBaseRules(), merged);
      const matches = detectWithRules(str, rules, merged);
      if (matches.length === 0) return str;
      let out = '';
      let cursor = 0;
      for (const m of matches) {
        out += str.slice(cursor, m.start);
        out += formatMaskValue(m._raw, m._rule, merged);
        cursor = m.end;
      }
      out += str.slice(cursor);
      return out;
    }

    function redactObject(input, options = {}) {
      const merged = mergeOpts(options);
      const keyRe = (merged.sensitiveKeyPattern instanceof RegExp || isRegExpLike(merged.sensitiveKeyPattern))
        ? merged.sensitiveKeyPattern
        : SENSITIVE_OBJECT_KEY_RE;
      const seen = new WeakSet();

      function walk(val, key = '') {
        if (key && keyRe.test(key)) {
          if (val === null || val === undefined || val === '') return val;
          return merged.placeholder || DEFAULT_PLACEHOLDER;
        }
        if (typeof val === 'string') {
          return redact(val, merged);
        }
        if (Array.isArray(val)) {
          if (seen.has(val)) return '[Circular]';
          seen.add(val);
          return val.map((item) => walk(item, ''));
        }
        if (val && typeof val === 'object') {
          if (seen.has(val)) return '[Circular]';
          seen.add(val);
          const out = {};
          for (const [k, v] of Object.entries(val)) {
            out[k] = walk(v, k);
          }
          return out;
        }
        return val;
      }

      return walk(input);
    }

    function registerRule(rawRule, opts = {}) {
      const compiled = validateRedactionRule(
        { ...rawRule, source: rawRule?.source || 'plugin' },
        { overrideBuiltins: Boolean(initOptions.overrideBuiltins || opts?.overrideBuiltins || rawRule?.overrideBuiltins) }
      );
      if (!registeredRules.has(compiled.id)) {
        let sameSourceCount = 0;
        for (const existing of registeredRules.values()) {
          if (existing.source === compiled.source) sameSourceCount += 1;
        }
        if (sameSourceCount >= baseDefaultOptions.maxRulesPerSource) {
          throw new Error(`INVALID_REDACTION_RULE: source "${compiled.source}" exceeded max custom rule limit (${baseDefaultOptions.maxRulesPerSource})`);
        }
      }
      registeredRules.set(compiled.id, compiled);
      return () => {
        if (registeredRules.get(compiled.id) === compiled) {
          registeredRules.delete(compiled.id);
        }
      };
    }

    function unregisterRule(ruleId) {
      return registeredRules.delete(String(ruleId || '').trim());
    }

    function listRules(options = {}) {
      const merged = mergeOpts(options);
      return resolveActiveRules(getCombinedBaseRules(), merged).map((r) => ({
        id: r.id,
        type: r.type,
        category: r.category,
        confidence: r.confidence,
        score: r.score,
        description: r.description,
        source: r.source
      }));
    }

    function create(childOptions = {}) {
      return createRedactor({
        ...baseDefaultOptions,
        ...childOptions,
        rules: [
          ...Array.from(registeredRules.values()),
          ...(Array.isArray(childOptions?.rules) ? childOptions.rules : [])
        ]
      });
    }

    return {
      detect,
      redact,
      redactObject,
      registerRule,
      unregisterRule,
      listRules,
      create
    };
  }

  const defaultRedactor = createRedactor();

  return {
    DEFAULT_PLACEHOLDER,
    SENSITIVE_OBJECT_KEY_RE,
    BUILTIN_REDACTION_RULES,
    BUILTIN_RULE_SAMPLES,
    validateRedactionRule,
    createRedactor,
    detect: defaultRedactor.detect,
    redact: defaultRedactor.redact,
    redactObject: defaultRedactor.redactObject,
    listRules: defaultRedactor.listRules
  };
});
