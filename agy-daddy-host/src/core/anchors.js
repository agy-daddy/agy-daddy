// @ts-check
'use strict';

const fs = require('fs');
const path = require('path');
const { satisfies } = require('../contracts/semver');

const DEFAULT_ANCHORS_PATH = path.resolve(__dirname, '..', '..', 'data', 'anchors.json');
const ANCHOR_PRESENCE_ALWAYS = 'always';
const ANCHOR_PRESENCE_ON_DEMAND = 'on-demand';

function normalizeAnchorPresence(raw) {
  return raw === ANCHOR_PRESENCE_ON_DEMAND ? ANCHOR_PRESENCE_ON_DEMAND : ANCHOR_PRESENCE_ALWAYS;
}

function loadAnchorsRegistry(options = {}) {
  const customPath = options.anchorsPath;
  const candidates = [];
  if (customPath) candidates.push(path.resolve(customPath));
  if (options.stateDir) candidates.push(path.join(path.resolve(options.stateDir), 'anchors.json'));
  candidates.push(DEFAULT_ANCHORS_PATH);

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.anchors) {
          return { ...parsed, sourcePath: p };
        }
      }
    } catch {}
  }
  return { schemaVersion: 1, anchors: {}, sourcePath: null };
}

function resolveAnchorSelectors(anchorName, antigravityVersion = '2.33.0', anchorsData = null) {
  const registry = anchorsData || loadAnchorsRegistry();
  const def = registry.anchors?.[anchorName];
  if (!def) {
    return { found: false, anchor: anchorName, presence: ANCHOR_PRESENCE_ALWAYS, selectors: [], closestHint: null };
  }
  const presence = normalizeAnchorPresence(def.presence);
  const versions = Array.isArray(def.versions) ? def.versions : [];
  for (const entry of versions) {
    if (!entry.range || satisfies(antigravityVersion, entry.range)) {
      return {
        found: true,
        anchor: anchorName,
        presence,
        selectors: Array.isArray(entry.selectors) ? [...entry.selectors] : [],
        closestHint: entry.closestHint || null,
        description: def.description || ''
      };
    }
  }
  const fallback = versions[0];
  return {
    found: Boolean(fallback),
    anchor: anchorName,
    presence,
    selectors: Array.isArray(fallback?.selectors) ? [...fallback.selectors] : [],
    closestHint: fallback?.closestHint || null,
    description: def.description || ''
  };
}

function checkAnchorHealth(anchorsData, antigravityVersion, queryFn, options = {}) {
  const registry = anchorsData || loadAnchorsRegistry();
  const expectedOnDemand = new Set(Array.isArray(options?.expectedOnDemand) ? options.expectedOnDemand : []);
  const matched = {};
  const missing = [];
  const alwaysMissing = [];
  const onDemandInactive = [];
  const onDemandMissing = [];
  const presenceByAnchor = {};
  for (const anchorName of Object.keys(registry.anchors || {})) {
    const resolved = resolveAnchorSelectors(anchorName, antigravityVersion, registry);
    presenceByAnchor[anchorName] = resolved.presence;
    let hitSelector = null;
    for (const sel of resolved.selectors) {
      try {
        if (queryFn(sel, anchorName)) {
          hitSelector = sel;
          break;
        }
      } catch {}
    }
    if (hitSelector) {
      matched[anchorName] = hitSelector;
    } else {
      missing.push(anchorName);
      if (resolved.presence === ANCHOR_PRESENCE_ON_DEMAND) {
        if (expectedOnDemand.has(anchorName)) {
          onDemandMissing.push(anchorName);
        } else {
          onDemandInactive.push(anchorName);
        }
      } else {
        alwaysMissing.push(anchorName);
      }
    }
  }
  return {
    healthy: missing.length === 0,
    alwaysHealthy: alwaysMissing.length === 0 && onDemandMissing.length === 0,
    matched,
    missing,
    alwaysMissing,
    onDemandInactive,
    onDemandMissing,
    presenceByAnchor
  };
}

function loadHealthAnchorsRegistry(options = {}) {
  const defaults = loadAnchorsRegistry();
  const active = loadAnchorsRegistry(options);
  return {
    ...active,
    anchors: Object.fromEntries(Object.entries(defaults.anchors).map(([name, definition]) => [
      name, active.anchors[name] || definition
    ]))
  };
}

function checkPluginAnchors(manifest, anchorHealth, options = {}) {
  const required = Array.isArray(manifest?.requires?.anchors) ? manifest.requires.anchors : [];
  if (!required.length) {
    return { ok: true, missing: [], inactive: [] };
  }
  const matched = anchorHealth?.matched || {};
  const statusByAnchor = anchorHealth?.statusByAnchor && typeof anchorHealth.statusByAnchor === 'object'
    ? anchorHealth.statusByAnchor
    : null;
  const ignoreInactive = Boolean(options?.ignoreInactive);
  const missing = [];
  const inactive = [];
  for (const name of required) {
    if (matched[name]) continue;
    if (ignoreInactive && statusByAnchor && statusByAnchor[name] === 'inactive') {
      inactive.push(name);
      continue;
    }
    missing.push(name);
  }
  return {
    ok: missing.length === 0,
    missing,
    inactive
  };
}

function buildResolvedAnchorsMap(anchorsData = null, antigravityVersion = '2.33.0') {
  const registry = anchorsData || loadAnchorsRegistry();
  const resolvedAnchors = {};
  for (const name of Object.keys(registry.anchors || {})) {
    const resolved = resolveAnchorSelectors(name, antigravityVersion, registry);
    resolvedAnchors[name] = {
      description: resolved.description || '',
      presence: resolved.presence,
      versions: [
        {
          range: antigravityVersion,
          selectors: Array.isArray(resolved.selectors) ? resolved.selectors : [],
          closestHint: resolved.closestHint || null
        }
      ]
    };
  }
  return {
    schemaVersion: registry.schemaVersion || 1,
    antigravityVersion,
    anchors: resolvedAnchors
  };
}

module.exports = {
  DEFAULT_ANCHORS_PATH,
  ANCHOR_PRESENCE_ALWAYS,
  ANCHOR_PRESENCE_ON_DEMAND,
  normalizeAnchorPresence,
  loadAnchorsRegistry,
  loadHealthAnchorsRegistry,
  resolveAnchorSelectors,
  checkAnchorHealth,
  checkPluginAnchors,
  buildResolvedAnchorsMap
};
