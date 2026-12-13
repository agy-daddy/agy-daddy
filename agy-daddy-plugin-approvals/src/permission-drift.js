// @ts-check
'use strict';

const TARGET_PRESET = 'AGENT_PERMISSION_PRESET_TURBO';
const TARGET_ARTIFACT_REVIEW_MODE = 'ARTIFACT_REVIEW_MODE_TURBO';

/**
 * Detect permission drift from Antigravity GetPermissionSettings response.
 * Verified on Antigravity 2.40.0:
 *   Response shape: { globalPreset, globalArtifactReviewMode, ... }
 * Gracefully degrades when RPC is unavailable or returns an unexpected structure.
 *
 * @param {any} raw
 */
function detectPermissionDrift(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      supported: false,
      status: 'unavailable',
      drifted: false,
      items: [],
      raw: null
    };
  }

  const globalPreset = typeof raw.globalPreset === 'string'
    ? raw.globalPreset
    : (typeof raw.global?.preset === 'string' ? raw.global.preset : '');
  const globalArtifactReviewMode = typeof raw.globalArtifactReviewMode === 'string'
    ? raw.globalArtifactReviewMode
    : (typeof raw.global?.artifactReviewMode === 'string' ? raw.global.artifactReviewMode : '');

  if (!globalPreset && !globalArtifactReviewMode) {
    return {
      supported: false,
      status: 'unsupported',
      drifted: false,
      items: [],
      raw
    };
  }

  const items = [];
  if (globalPreset && globalPreset !== TARGET_PRESET) {
    items.push({
      key: 'globalPreset',
      current: globalPreset,
      expected: TARGET_PRESET
    });
  }
  if (globalArtifactReviewMode && globalArtifactReviewMode !== TARGET_ARTIFACT_REVIEW_MODE) {
    items.push({
      key: 'globalArtifactReviewMode',
      current: globalArtifactReviewMode,
      expected: TARGET_ARTIFACT_REVIEW_MODE
    });
  }

  const projectPreset = typeof raw.project?.preset === 'string' ? raw.project.preset : '';
  const projectArtifact = typeof raw.project?.artifactReviewMode === 'string' ? raw.project.artifactReviewMode : '';
  if (projectPreset && projectPreset !== TARGET_PRESET && projectPreset !== 'AGENT_PERMISSION_PRESET_UNSPECIFIED') {
    items.push({
      key: 'projectPreset',
      current: projectPreset,
      expected: TARGET_PRESET
    });
  }
  if (projectArtifact && projectArtifact !== TARGET_ARTIFACT_REVIEW_MODE && projectArtifact !== 'ARTIFACT_REVIEW_MODE_UNSPECIFIED') {
    items.push({
      key: 'projectArtifactReviewMode',
      current: projectArtifact,
      expected: TARGET_ARTIFACT_REVIEW_MODE
    });
  }

  return {
    supported: true,
    status: items.length > 0 ? 'drifted' : 'aligned',
    drifted: items.length > 0,
    items,
    globalPreset,
    globalArtifactReviewMode
  };
}

async function checkPermissionDrift(rpc) {
  if (!rpc || typeof rpc.call !== 'function') {
    return {
      ok: true,
      supported: false,
      status: 'unavailable',
      drifted: false,
      items: []
    };
  }
  try {
    const res = await rpc.call('GetPermissionSettings', {});
    return {
      ok: true,
      ...detectPermissionDrift(res)
    };
  } catch (err) {
    return {
      ok: true,
      supported: false,
      status: 'unavailable',
      drifted: false,
      items: [],
      reason: String(err?.message || err || 'RPC_FAILED')
    };
  }
}

/**
 * Explicitly align global permission settings to Turbo on user click,
 * then read back GetPermissionSettings to verify.
 */
async function alignPermissionSettings(rpc) {
  if (!rpc || typeof rpc.call !== 'function') {
    return {
      ok: false,
      errorCode: 'RPC_UNAVAILABLE',
      message: 'RPC client is unavailable'
    };
  }
  try {
    const beforeRaw = await rpc.call('GetPermissionSettings', {}).catch(() => null);
    const before = detectPermissionDrift(beforeRaw);

    await rpc.call('UpdatePermissionSettings', {
      preset: TARGET_PRESET,
      artifactReviewMode: TARGET_ARTIFACT_REVIEW_MODE
    });

    const afterRaw = await rpc.call('GetPermissionSettings', {});
    const after = detectPermissionDrift(afterRaw);
    return {
      ok: true,
      aligned: after.supported && !after.drifted,
      before,
      after
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: String(err?.code || 'PERMISSION_ALIGN_FAILED'),
      message: String(err?.message || err || 'Failed to align permission settings')
    };
  }
}

module.exports = {
  TARGET_PRESET,
  TARGET_ARTIFACT_REVIEW_MODE,
  detectPermissionDrift,
  checkPermissionDrift,
  alignPermissionSettings
};
