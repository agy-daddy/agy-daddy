'use strict';

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const SCALE_CONFIG = {
  hour: { unitMs: HOUR_MS, pxPerUnit: 64, minSpanUnits: 6, padUnitsBefore: 1, padUnitsAfter: 2 },
  day: { unitMs: DAY_MS, pxPerUnit: 112, minSpanUnits: 4, padUnitsBefore: 0.5, padUnitsAfter: 1 },
  week: { unitMs: WEEK_MS, pxPerUnit: 150, minSpanUnits: 3, padUnitsBefore: 0.3, padUnitsAfter: 0.5 }
};

function parseTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

function normalizeDepToken(token, selfId, selfNumber) {
  const raw = String(token || '').trim();
  if (!raw) return null;
  const numMatch = raw.match(/^#?(\d+)$/);
  if (numMatch) {
    const normalized = `#${Number(numMatch[1])}`;
    if (selfId && String(selfId) === normalized) return null;
    if (selfNumber && Number(selfNumber) === Number(numMatch[1])) return null;
    return normalized;
  }
  if (selfId && String(selfId) === raw) return null;
  return raw;
}

function parseTaskDependencies(task = {}) {
  const seen = new Set();
  const out = [];
  const addToken = (tok) => {
    const norm = normalizeDepToken(tok, task.id, task.number);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  };

  if (Array.isArray(task.deps)) {
    for (const d of task.deps) addToken(d);
  }

  const body = String(task.body || '');
  if (body) {
    // Match "Blocked by #12, #34" or "Depends on: #12 and #34"
    const lineRe = /(?:^|\n)\s*(?:[-*]\s*)?(?:blocked[- ]by|depends[- ]on)\s*:?\s*([^\n]+)/gi;
    let m;
    while ((m = lineRe.exec(body)) !== null) {
      const refMatches = m[1].match(/#[0-9]+/g);
      if (refMatches) {
        for (const r of refMatches) addToken(r);
      }
    }

    // Also match inline "deps: T-001, #12"
    const depsRe = /(?:^|\n)\s*(?:[-*]\s*)?deps\s*:\s*([^\n]+)/gi;
    while ((m = depsRe.exec(body)) !== null) {
      for (const part of m[1].split(/[,;\s]+/)) {
        if (/^(?:#?\d+|[A-Za-z]+-\d+)$/.test(part.trim())) {
          addToken(part);
        }
      }
    }
  }

  return out;
}

function deriveTaskTimelineInterval(task = {}, nowMs = Date.now()) {
  const createdMs = parseTimestamp(task.createdAt);
  const workStartedMs =
    parseTimestamp(task.startedAt) ||
    parseTimestamp(task.headlessSession?.startedAt) ||
    parseTimestamp(task.externalSession?.startedAt) ||
    parseTimestamp(task.externalSession?.createdAt) ||
    parseTimestamp(task.hostSession?.startedAt) ||
    parseTimestamp(task.pull?.createdAt);

  const candidates = [createdMs, workStartedMs].filter((v) => v !== null);
  const startMs = candidates.length > 0 ? Math.min(...candidates) : nowMs - HOUR_MS;

  const stage = task.stage || (task.done ? 'Done' : 'Plan');
  const isOngoing = !task.done && stage !== 'Done';

  let endMs;
  if (isOngoing) {
    endMs = Math.max(nowMs, startMs + 60_000);
  } else {
    const closedCandidate =
      parseTimestamp(task.pull?.mergedAt) ||
      parseTimestamp(task.closedAt) ||
      parseTimestamp(task.updatedAt) ||
      nowMs;
    endMs = Math.max(closedCandidate, startMs + 60_000);
  }

  const boundedWorkStart =
    workStartedMs !== null && workStartedMs > startMs && workStartedMs < endMs
      ? workStartedMs
      : null;

  return {
    startMs,
    endMs,
    workStartedMs: boundedWorkStart,
    isOngoing,
    stage
  };
}

function extractMilestones(tasks = []) {
  const map = new Map();
  for (const task of tasks) {
    const msObj = task?.milestone;
    if (!msObj || typeof msObj !== 'object') continue;
    const dueOn = msObj.dueOn || msObj.due_on || '';
    const dueMs = parseTimestamp(dueOn);
    if (dueMs === null) continue;
    const title = String(msObj.title || `Milestone #${msObj.number || ''}`).trim();
    const key = `${title}|${dueMs}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        title,
        dueOn,
        dueMs,
        taskIds: []
      });
    }
    map.get(key).taskIds.push(String(task.id));
  }
  return Array.from(map.values()).sort((a, b) => a.dueMs - b.dueMs);
}

function formatTickLabel(ms, scale, stepUnits) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  const mm = pad(d.getUTCMonth() + 1);
  const dd = pad(d.getUTCDate());
  if (scale === 'hour') {
    const hh = pad(d.getUTCHours());
    if (d.getUTCHours() === 0 || stepUnits >= 24) {
      return `${mm}/${dd} ${hh}:00`;
    }
    return `${hh}:00`;
  }
  if (scale === 'week') {
    return `${mm}/${dd}`;
  }
  return `${mm}/${dd}`;
}

function computeGanttRange({ intervals = [], milestones = [], nowMs = Date.now(), scale = 'day', minWidthPx = 560 } = {}) {
  const cfg = SCALE_CONFIG[scale] || SCALE_CONFIG.day;
  const points = [nowMs];
  for (const iv of intervals) {
    if (Number.isFinite(iv.startMs)) points.push(iv.startMs);
    if (Number.isFinite(iv.endMs)) points.push(iv.endMs);
  }
  for (const m of milestones) {
    if (Number.isFinite(m.dueMs)) points.push(m.dueMs);
  }

  let rawMin = Math.min(...points);
  let rawMax = Math.max(...points);
  const minSpanMs = cfg.minSpanUnits * cfg.unitMs;
  if (rawMax - rawMin < minSpanMs) {
    const mid = (rawMin + rawMax) / 2;
    rawMin = Math.min(rawMin, mid - minSpanMs / 2);
    rawMax = Math.max(rawMax, mid + minSpanMs / 2);
  }

  const minMs = Math.floor((rawMin - cfg.padUnitsBefore * cfg.unitMs) / cfg.unitMs) * cfg.unitMs;
  const maxMs = Math.ceil((rawMax + cfg.padUnitsAfter * cfg.unitMs) / cfg.unitMs) * cfg.unitMs;
  const spanMs = Math.max(cfg.unitMs, maxMs - minMs);
  const rawUnits = spanMs / cfg.unitMs;

  // Keep DOM tick count bounded (<= 90 ticks) for huge spans while preserving zoom proportionality
  const stepUnits = rawUnits > 90 ? Math.ceil(rawUnits / 72) : 1;
  const effectivePxPerUnit = rawUnits > 90 ? Math.max(12, Math.round(cfg.pxPerUnit * (90 / rawUnits))) : cfg.pxPerUnit;
  const totalWidthPx = Math.max(minWidthPx, Math.round(rawUnits * effectivePxPerUnit));

  const timeToX = (ms) => {
    const ratio = (ms - minMs) / spanMs;
    return Math.round(Math.max(0, Math.min(1, ratio)) * totalWidthPx);
  };

  const ticks = [];
  const stepMs = stepUnits * cfg.unitMs;
  for (let t = minMs; t <= maxMs; t += stepMs) {
    ticks.push({
      ms: t,
      x: timeToX(t),
      label: formatTickLabel(t, scale, stepUnits)
    });
  }

  return {
    scale,
    minMs,
    maxMs,
    spanMs,
    totalWidthPx,
    ticks,
    nowX: timeToX(nowMs),
    timeToX
  };
}

function buildGanttModel({
  tasks = [],
  nowMs = Date.now(),
  scale = 'day',
  stageFilter = 'all',
  pullChecksCache = null,
  minWidthPx = 560
} = {}) {
  const allTasks = Array.isArray(tasks) ? tasks : [];
  const filteredTasks = allTasks.filter((task) => {
    const stage = task.stage || (task.done ? 'Done' : 'Plan');
    if (stageFilter === 'active') return stage !== 'Done' && !task.done;
    if (stageFilter && stageFilter !== 'all') return stage === stageFilter;
    return true;
  });

  const rawRows = filteredTasks.map((task) => {
    const interval = deriveTaskTimelineInterval(task, nowMs);
    const deps = parseTaskDependencies(task);
    const prNum = task?.pull?.number ? Number(task.pull.number) : 0;
    const cachedChecks = prNum && pullChecksCache instanceof Map ? pullChecksCache.get(prNum) : null;
    const checksList = Array.isArray(cachedChecks?.checks) ? cachedChecks.checks : [];
    const hasFailedCheck = checksList.some((c) => {
      const st = String(c.conclusion || c.state || c.status || '').toLowerCase();
      return st === 'failure' || st === 'failed' || st === 'error' || st === 'timed_out';
    });

    const badges = {
      running: Boolean(
        task.headlessSession?.status === 'running' ||
          task.hostSession?.status === 'running' ||
          task.hostSession?.active
      ),
      approval: Array.isArray(task.pendingApprovals) && task.pendingApprovals.length > 0,
      ciFailed: Boolean(hasFailedCheck || task.pull?.checksSummary?.failed > 0)
    };

    return { task, interval, deps, badges };
  });

  const milestones = extractMilestones(filteredTasks);
  const range = computeGanttRange({
    intervals: rawRows.map((r) => r.interval),
    milestones,
    nowMs,
    scale,
    minWidthPx
  });

  const rowIndexById = new Map();
  const rows = rawRows.map((r, idx) => {
    const idKey = String(r.task.id);
    rowIndexById.set(idKey, idx);
    if (r.task.number) rowIndexById.set(`#${Number(r.task.number)}`, idx);
    const startX = range.timeToX(r.interval.startMs);
    const endX = range.timeToX(r.interval.endMs);
    const barWidth = Math.max(14, endX - startX);
    const workStartX = r.interval.workStartedMs ? range.timeToX(r.interval.workStartedMs) : null;
    return {
      ...r,
      index: idx,
      startX,
      endX: startX + barWidth,
      barWidth,
      workStartX
    };
  });

  const edges = [];
  for (const row of rows) {
    for (const depId of row.deps) {
      const fromIdx = rowIndexById.get(String(depId));
      if (fromIdx === undefined || fromIdx === row.index) continue;
      const fromRow = rows[fromIdx];
      edges.push({
        fromRow: fromIdx,
        toRow: row.index,
        fromId: String(fromRow.task.id),
        toId: String(row.task.id),
        fromX: fromRow.endX,
        toX: row.startX
      });
    }
  }

  const milestoneLines = milestones.map((m) => ({
    ...m,
    x: range.timeToX(m.dueMs)
  }));

  return {
    rows,
    milestones: milestoneLines,
    edges,
    range
  };
}

module.exports = {
  HOUR_MS,
  DAY_MS,
  WEEK_MS,
  parseTimestamp,
  parseTaskDependencies,
  deriveTaskTimelineInterval,
  extractMilestones,
  computeGanttRange,
  buildGanttModel
};
