// @ts-check
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { t } = require('./i18n');

const DEFAULT_MAX_OUTBOX_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_INBOUND_BYTES = 20 * 1024 * 1024;

const IMAGE_EXT_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
});

const DOC_EXT_MIME = Object.freeze({
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.log': 'text/plain',
  '.js': 'text/javascript',
  '.ts': 'text/typescript',
  '.py': 'text/x-python'
});

const FORBIDDEN_PATH_PATTERNS = Object.freeze([
  /^\/+$/,
  /^~\/?$/,
  /^[A-Za-z]:[\\/]?$/,
  /^\/\//,
  /(?:^|\/)\.ssh(?:$|\/)/i,
  /(?:^|\/)\.aws(?:$|\/)/i,
  /(?:^|\/)\.gnupg(?:$|\/)/i,
  /(?:^|\/)\.kube(?:$|\/)/i,
  /(?:^|\/)\.netrc$/i,
  /(?:^|\/)\.npmrc$/i,
  /(?:^|\/)\.env(?:\.[^/]*)?$/i,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/i,
  /(?:^|\/)[^/]*\.(?:pem|key|p12|pfx|jks)$/i,
  /(?:^|\/)notifications-secrets\.json$/i,
  /(?:^|\/)host-settings\.json$/i,
  /(?:^|\/)plugins-data\/[^/]+\/settings\.json$/i,
  /(?:^|\/)telegram-bot-state\.json$/i,
  /^\/(?:private\/)?etc(?:$|\/)/i,
  /^\/(?:proc|sys|dev)(?:$|\/)/i,
  /^[A-Za-z]:\/Windows(?:$|\/)/i
]);

function normalizeSlashPath(raw) {
  const forward = String(raw || '').trim().replace(/\\/g, '/');
  if (!forward) return '';
  if (/^\/\/[?.]\//.test(forward) || forward.startsWith('//')) return forward;
  const collapsed = forward.replace(/\/+/g, '/');
  if (/^[A-Za-z]:\/?$/.test(collapsed)) {
    return collapsed.length === 2 ? `${collapsed}/` : collapsed;
  }
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

function isForbiddenOutboxPath(rawPath, homeDir = os.homedir()) {
  if (typeof rawPath !== 'string') return true;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || /[*?]/.test(trimmed)) return true;
  if (/^\\\\[?.]\\/.test(trimmed) || trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return true;
  const normalized = normalizeSlashPath(trimmed);
  if (!normalized || normalized.split('/').includes('..')) return true;
  if (FORBIDDEN_PATH_PATTERNS.some((re) => re.test(normalized))) return true;
  if (homeDir) {
    const normHome = normalizeSlashPath(homeDir);
    if (normHome) {
      const isWin = process.platform === 'win32' || /^[A-Za-z]:\//.test(normalized) || /^[A-Za-z]:\//.test(normHome);
      const cmpPath = isWin ? normalized.toLowerCase() : normalized;
      const cmpHome = isWin ? normHome.toLowerCase() : normHome;
      if (cmpPath === cmpHome || cmpHome.startsWith(cmpPath === '/' ? '/' : `${cmpPath}/`)) {
        return true;
      }
    }
  }
  return false;
}

function sanitizeFilename(rawName, fallbackExt = '') {
  const base = path.basename(String(rawName || '').replace(/\\/g, '/'));
  let clean = base.replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_').replace(/^\.+/, '');
  if (!clean || clean === '.' || clean === '..') {
    clean = `file_${Date.now()}${fallbackExt || ''}`;
  }
  if (clean.length > 120) {
    const ext = path.extname(clean).slice(0, 16);
    const stem = clean.slice(0, 120 - ext.length);
    clean = `${stem}${ext}`;
  }
  return clean;
}

function isPathInsideRoot(candidatePath, rootPath) {
  const rel = path.relative(rootPath, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveSafeOutboxFile(rawPath, {
  allowedRoots = [],
  allowAnyDir = false,
  forbiddenPaths = [],
  maxBytes = DEFAULT_MAX_OUTBOX_BYTES,
  homeDir = os.homedir(),
  locale = 'zh-CN'
} = {}) {
  const input = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!input) {
    return { ok: false, errorCode: 'INVALID_PATH', error: t('sec.emptyPath', {}, locale) };
  }
  if (isForbiddenOutboxPath(input, homeDir)) {
    return { ok: false, errorCode: 'FORBIDDEN_PATH', error: t('sec.forbiddenPath', {}, locale) };
  }

  const realRoots = [];
  for (const r of Array.isArray(allowedRoots) ? allowedRoots : []) {
    if (typeof r !== 'string' || !r.trim()) continue;
    try {
      realRoots.push(fs.realpathSync(r.trim()));
    } catch {}
  }

  if (!allowAnyDir && realRoots.length === 0) {
    return { ok: false, errorCode: 'NO_ALLOWED_ROOT', error: t('sec.noAllowedRoot', {}, locale) };
  }

  let candidate = input;
  if (homeDir && (candidate.startsWith('~/') || candidate.startsWith('~\\'))) {
    candidate = path.join(homeDir, candidate.slice(2));
  }
  if (!path.isAbsolute(candidate)) {
    const baseRoot = realRoots[0] || process.cwd();
    candidate = path.resolve(baseRoot, candidate);
  }

  let realTarget;
  try {
    realTarget = fs.realpathSync(candidate);
  } catch (err) {
    return { ok: false, errorCode: 'FILE_NOT_FOUND', error: t('sec.fileNotFound', { code: err?.code || 'ENOENT' }, locale) };
  }

  if (isForbiddenOutboxPath(realTarget, homeDir)) {
    return { ok: false, errorCode: 'FORBIDDEN_PATH', error: t('sec.forbiddenSymlink', {}, locale) };
  }

  const resolvedForbidden = [];
  for (const fp of Array.isArray(forbiddenPaths) ? forbiddenPaths : []) {
    if (typeof fp !== 'string' || !fp.trim()) continue;
    try {
      resolvedForbidden.push(fs.realpathSync(fp.trim()));
    } catch {
      resolvedForbidden.push(path.resolve(fp.trim()));
    }
  }
  if (resolvedForbidden.some((fp) => {
    const isWin = process.platform === 'win32';
    return isWin ? realTarget.toLowerCase() === fp.toLowerCase() : realTarget === fp;
  })) {
    return { ok: false, errorCode: 'FORBIDDEN_PATH', error: t('sec.forbiddenSymlink', {}, locale) };
  }

  if (!allowAnyDir) {
    const inside = realRoots.some((root) => isPathInsideRoot(realTarget, root));
    if (!inside) {
      return { ok: false, errorCode: 'PATH_OUTSIDE_ALLOWED_ROOTS', error: t('sec.outsideAllowedRoots', {}, locale) };
    }
  }

  let stat;
  try {
    stat = fs.statSync(realTarget);
  } catch {
    return { ok: false, errorCode: 'STAT_FAILED', error: t('sec.statFailed', {}, locale) };
  }
  if (!stat.isFile()) {
    return { ok: false, errorCode: 'NOT_A_FILE', error: t('sec.notAFile', {}, locale) };
  }
  if (stat.size > maxBytes) {
    return { ok: false, errorCode: 'FILE_TOO_LARGE', error: t('sec.fileTooLarge', { size: stat.size, max: maxBytes }, locale) };
  }

  const ext = path.extname(realTarget).toLowerCase();
  const isImage = Boolean(IMAGE_EXT_MIME[ext]);
  const mimeType = IMAGE_EXT_MIME[ext] || DOC_EXT_MIME[ext] || 'application/octet-stream';

  return {
    ok: true,
    realPath: realTarget,
    size: stat.size,
    filename: path.basename(realTarget),
    isImage,
    mimeType
  };
}

function parseOutboxRoots(rawValue, fallbackRoots = []) {
  const roots = [];
  if (typeof rawValue === 'string' && rawValue.trim()) {
    for (const part of rawValue.split(/[\n,;]+/)) {
      const clean = part.trim();
      if (clean) roots.push(clean);
    }
  } else if (Array.isArray(rawValue)) {
    for (const part of rawValue) {
      if (typeof part === 'string' && part.trim()) roots.push(part.trim());
    }
  }
  for (const fb of fallbackRoots) {
    if (typeof fb === 'string' && fb.trim() && !roots.includes(fb.trim())) {
      roots.push(fb.trim());
    }
  }
  return roots;
}

function normalizeIdStr(val) {
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

/** @param {Record<string, any>} [opts] */
function isAuthorizedSender({ chatId, userId, chatType, config = {}, pairingState = {} } = {}) {
  const cid = normalizeIdStr(chatId);
  const uid = normalizeIdStr(userId);
  if (!cid) return false;

  const cfgAllowedChat = normalizeIdStr(config.allowedChatId || config.chatId);
  const cfgAllowedUser = normalizeIdStr(config.allowedUserId);
  const pairedChat = normalizeIdStr(pairingState.pairedChatId);
  const pairedUser = normalizeIdStr(pairingState.pairedUserId);

  const effectiveChat = cfgAllowedChat || pairedChat;
  const effectiveUser = cfgAllowedUser || pairedUser;

  if (!effectiveChat && !effectiveUser) {
    return false;
  }

  // Group/channel chats are only allowed if explicitly matched by allowedChatId (never via pairing)
  if (chatType && chatType !== 'private' && !cfgAllowedChat) {
    return false;
  }

  if (effectiveChat && cid !== effectiveChat) {
    return false;
  }
  if (effectiveUser && uid !== effectiveUser) {
    return false;
  }
  return true;
}

module.exports = {
  DEFAULT_MAX_OUTBOX_BYTES,
  DEFAULT_MAX_INBOUND_BYTES,
  IMAGE_EXT_MIME,
  DOC_EXT_MIME,
  isForbiddenOutboxPath,
  sanitizeFilename,
  resolveSafeOutboxFile,
  parseOutboxRoots,
  isAuthorizedSender
};
