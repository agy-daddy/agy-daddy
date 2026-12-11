// @ts-check
'use strict';

const constants = require('../src/contracts/constants');
const semver = require('../src/contracts/semver');
const validator = require('../src/contracts/manifest-validator');
const mockHarness = require('./mock-harness');
const createPlugin = require('./create-plugin');
const redactor = require('../src/core/redactor');
const formatUtils = require('../src/core/format-utils');

module.exports = {
  ...constants,
  ...semver,
  ...validator,
  ...mockHarness,
  ...createPlugin,
  BUILTIN_REDACTION_RULES: redactor.BUILTIN_REDACTION_RULES,
  BUILTIN_RULE_SAMPLES: redactor.BUILTIN_RULE_SAMPLES,
  validateRedactionRule: redactor.validateRedactionRule,
  createRedactor: redactor.createRedactor,
  detect: redactor.detect,
  redact: redactor.redact,
  redactObject: redactor.redactObject,
  listRedactionRules: redactor.listRules,
  escapeHtml: formatUtils.escapeHtml,
  formatBytes: formatUtils.formatBytes,
  formatDurationMs: formatUtils.formatDurationMs
};
