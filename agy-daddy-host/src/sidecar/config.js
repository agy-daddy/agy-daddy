// @ts-check
'use strict';

const path = require('path');
const { getStateDir } = require('../core/paths');
const { safeReadJsonSync, safeWriteJsonSync } = require('../core/storage');

const VALID_SIDECAR_MODES = new Set(['sidecar-only', 'dual']);
const VALID_LOCALES = new Set(['auto', 'zh-CN', 'en']);
const VALID_THEMES = new Set(['auto', 'light', 'dark']);

const DEFAULT_SIDECAR_CONFIG = Object.freeze({
  schemaVersion: 1,
  mode: 'sidecar-only',
  locale: 'auto',
  theme: 'auto',
  updatedAt: null
});

function getSidecarConfigPath(options = {}) {
  return path.join(getStateDir(options), 'sidecar-config.json');
}

/**
 * @param {Record<string, any>} [patch]
 * @param {Record<string, any>} [base]
 */
function normalizeSidecarConfig(patch = {}, base = DEFAULT_SIDECAR_CONFIG) {
  const srcBase = base && typeof base === 'object' ? base : DEFAULT_SIDECAR_CONFIG;
  const srcPatch = patch && typeof patch === 'object' ? patch : {};

  const rawMode = srcPatch.mode !== undefined ? srcPatch.mode : srcBase.mode;
  const mode = VALID_SIDECAR_MODES.has(rawMode) ? String(rawMode) : DEFAULT_SIDECAR_CONFIG.mode;

  const rawLocale = srcPatch.locale !== undefined ? srcPatch.locale : srcBase.locale;
  const locale = VALID_LOCALES.has(rawLocale) ? String(rawLocale) : DEFAULT_SIDECAR_CONFIG.locale;

  const rawTheme = srcPatch.theme !== undefined ? srcPatch.theme : srcBase.theme;
  const theme = VALID_THEMES.has(rawTheme) ? String(rawTheme) : DEFAULT_SIDECAR_CONFIG.theme;

  const updatedAt = typeof srcPatch.updatedAt === 'string'
    ? srcPatch.updatedAt
    : (typeof srcBase.updatedAt === 'string' ? srcBase.updatedAt : null);

  return {
    schemaVersion: 1,
    mode,
    locale,
    theme,
    updatedAt
  };
}

function readSidecarConfig(options = {}) {
  const configPath = getSidecarConfigPath(options);
  const res = safeReadJsonSync(configPath, null, { quarantineCorrupt: false });
  return normalizeSidecarConfig(res?.data || {}, DEFAULT_SIDECAR_CONFIG);
}

function writeSidecarConfig(patch = {}, options = {}) {
  const configPath = getSidecarConfigPath(options);
  const current = readSidecarConfig(options);
  const next = normalizeSidecarConfig(
    { ...patch, updatedAt: new Date().toISOString() },
    current
  );
  safeWriteJsonSync(configPath, next);
  return next;
}

module.exports = {
  VALID_SIDECAR_MODES,
  VALID_LOCALES,
  VALID_THEMES,
  DEFAULT_SIDECAR_CONFIG,
  getSidecarConfigPath,
  normalizeSidecarConfig,
  readSidecarConfig,
  writeSidecarConfig
};
