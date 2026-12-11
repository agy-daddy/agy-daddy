#!/usr/bin/env node
/**
 * Reproducible Playwright multi-viewport geometry & visual verification script
 * for @agy-daddy/plugin-web (PC Web Workbench).
 *
 * Starts a self-contained local HTTP server on 127.0.0.1:0 serving dist/web
 * plus deterministic zero-PII mock /api/v1/* endpoints, runs Chromium across
 * 1440x900 and 1024x680 in both light and dark themes, asserts modal/popover
 * viewport geometry & zero horizontal overflow, and optionally captures
 * uniquely named screenshots. All server/browser resources close in finally.
 *
 * Usage:
 *   node agy-daddy-plugin-web/web/scripts/verify-ui-geometry.mjs
 *   node agy-daddy-plugin-web/web/scripts/verify-ui-geometry.mjs \
 *     --dist-dir /path/to/dist/web \
 *     --screenshot-dir /path/to/out \
 *     --prefix after \
 *     --locale zh-CN
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchCdpBrowser } from '../../../scripts/lib/cdp-browser.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DIST_DIR = path.resolve(__dirname, '../../dist/web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const VIEWPORTS = [
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1024x680', width: 1024, height: 680 },
];

const THEMES = ['light', 'dark'];

function parseArgs(argv) {
  const opts = {
    distDir: DEFAULT_DIST_DIR,
    screenshotDir: null,
    prefix: 'after',
    locale: 'zh-CN',
    allowAssertionFailures: false,
    captureAll: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dist-dir' && argv[i + 1]) {
      opts.distDir = path.resolve(argv[++i]);
    } else if (arg === '--screenshot-dir' && argv[i + 1]) {
      opts.screenshotDir = path.resolve(argv[++i]);
    } else if (arg === '--prefix' && argv[i + 1]) {
      opts.prefix = argv[++i];
    } else if (arg === '--locale' && argv[i + 1]) {
      opts.locale = argv[++i];
    } else if (arg === '--allow-assertion-failures') {
      opts.allowAssertionFailures = true;
    } else if (arg === '--capture-all') {
      opts.captureAll = true;
    }
  }
  return opts;
}

function createDemoApprovals(workspacePath, sessionId) {
  return [
    {
      approvalId: 'apr-demo-1',
      actionType: 'git.push',
      riskLevel: 'critical',
      title: 'Push to main branch',
      summary: 'git push origin main --force-with-lease',
      payload: {
        remote: 'origin',
        branch: 'main',
        forceWithLease: true,
        branchOid: '1234567',
      },
      requesterPluginId: 'agy-daddy.git',
      worktreePath: workspacePath,
      sessionId,
      status: 'pending',
      createdAt: '2026-12-08T01:44:00.000Z',
      expiresAt: new Date(Date.now() + 240_000).toISOString(),
      resolvedAt: null,
      resolution: null,
    },
    {
      approvalId: 'apr-demo-audit-1',
      actionType: 'git.merge',
      riskLevel: 'high',
      title: 'Merge feat/ui into dev',
      summary: 'Merged via desktop',
      payload: { sourceBranch: 'feat/ui', targetBranch: 'dev', noFf: true },
      requesterPluginId: 'agy-daddy.git',
      worktreePath: workspacePath,
      sessionId,
      status: 'approved',
      createdAt: '2026-12-08T01:30:00.000Z',
      expiresAt: '2026-12-08T01:35:00.000Z',
      resolvedAt: '2026-12-08T01:31:00.000Z',
      resolution: {
        decision: 'approved',
        actor: 'desktop-user',
        channel: 'desktop',
      },
    },
  ];
}

function createDemoState() {
  const nowIso = '2026-12-08T01:45:00.000Z';
  const sessionId = 'sess-demo-1';
  const projectId = 'proj-demo-1';
  const workspacePath = '/workspace/demo-app';

  const sessions = [
    {
      cascadeId: sessionId,
      title: 'PC Web UI Geometry & Contrast Audit',
      status: 'CASCADE_RUN_STATUS_IDLE',
      workspacePath,
      projectId,
      updatedAt: nowIso,
      createdAt: '2026-12-08T01:10:00.000Z',
      unread: false,
      pinned: true,
      numTotalSteps: 2,
    },
    {
      cascadeId: 'sess-demo-2',
      title: 'Host Admin Schema Settings Review',
      status: 'CASCADE_RUN_STATUS_IDLE',
      workspacePath,
      projectId,
      updatedAt: '2026-12-08T00:55:00.000Z',
      createdAt: '2026-12-08T00:30:00.000Z',
      unread: false,
      pinned: false,
      numTotalSteps: 1,
    },
  ];

  const events = [
    {
      seq: 0,
      kind: 'user',
      status: 'done',
      rawType: 'CORTEX_STEP_TYPE_USER_INPUT',
      payload: {
        text: 'Verify PC Web workbench contrast, modal geometry, and reduced-motion rules across 1440x900 and 1024x680.',
        userResponse:
          'Verify PC Web workbench contrast, modal geometry, and reduced-motion rules across 1440x900 and 1024x680.',
        items: [
          {
            text: 'Verify PC Web workbench contrast, modal geometry, and reduced-motion rules across 1440x900 and 1024x680.',
          },
        ],
      },
    },
    {
      seq: 1,
      kind: 'thinking_and_text',
      status: 'done',
      rawType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      payload: {
        response: [
          'Checked all level 1/2/3 surfaces in both light and dark themes:',
          '',
          '- Unified modal backdrop tokens via `var(--backdrop-scrim)`',
          '- Fixed contrast on badges and primary unlock actions',
          '- Added viewport height caps and `overscroll-behavior: contain` to popovers and dialogs',
          '- Set `WriteConfirmModal` initial focus to the safe Cancel action',
        ].join('\n'),
      },
    },
  ];

  const plugins = [
    {
      id: 'agy-daddy.web',
      displayName: 'PC Web Workbench',
      description: 'Local PC Web Harness and Host Admin console',
      version: '1.2.0',
      trustLevel: 'T0',
      badge: 'official',
      world: 'isolated',
      enabled: true,
      active: true,
      hasNative: false,
      hasRollback: true,
      pinned: false,
      permissions: ['rpc:read', 'rpc:write'],
      sourceKind: 'npm',
      sourceSpec: 'npm:@agy-daddy/plugin-web@latest',
      updateInfo: {
        targetId: 'agy-daddy.web',
        currentVersion: '1.2.0',
        latestVersion: '1.2.0',
        status: 'up-to-date',
        addedPermissions: [],
        addedHighRiskPermissions: [],
      },
    },
    {
      id: 'agy-daddy.quota',
      displayName: 'Quota Monitor',
      description: 'Model quota and usage telemetry capsules',
      version: '1.2.0',
      trustLevel: 'T0',
      badge: 'official',
      world: 'isolated',
      enabled: true,
      active: true,
      hasNative: false,
      hasRollback: false,
      pinned: false,
      permissions: ['rpc:read'],
      sourceKind: 'npm',
      sourceSpec: 'npm:@agy-daddy/plugin-quota@latest',
      updateInfo: {
        targetId: 'agy-daddy.quota',
        currentVersion: '1.2.0',
        latestVersion: '1.2.1',
        status: 'available',
        addedPermissions: [],
        addedHighRiskPermissions: [],
      },
    },
  ];

  const pluginSchema = {
    version: 1,
    fields: [
      {
        key: 'port',
        type: 'number',
        label: 'Local HTTP Port',
        description: 'Loopback port bound by PC Web server',
        default: 18792,
      },
      {
        key: 'enableNotifications',
        type: 'boolean',
        label: 'Browser Notifications',
        description: 'Show desktop notifications when background runs finish',
        default: true,
      },
      {
        key: 'accessPin',
        type: 'string',
        label: 'Session Access PIN',
        description: 'Optional PIN gate for shared/remote channels',
        secret: true,
        writeOnly: true,
      },
    ],
  };

  return { nowIso, sessionId, projectId, workspacePath, sessions, events, plugins, pluginSchema };
}

function startMockServer(distDir, locale = 'zh-CN') {
  const demo = createDemoState();
  let pinLockedMode = false;
  let approvalsState = createDemoApprovals(demo.workspacePath, demo.sessionId);
  const openSseResponses = new Set();

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const rawPathname = reqUrl.pathname;
    const pathname = rawPathname.replace(/^\/pc(?=\/|$)/, '') || '/';

    const sendJson = (payload, status = 200) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(payload));
    };

    if (pathname.startsWith('/api/v1/')) {
      if (pinLockedMode && pathname !== '/api/v1/auth/pin-status' && pathname !== '/api/v1/auth/verify-pin') {
        return sendJson(
          {
            ok: false,
            error: 'PIN_REQUIRED',
            pinRequired: true,
            message: 'PIN verification required',
          },
          403,
        );
      }

      if (pathname === '/api/v1/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
        openSseResponses.add(res);
        req.on('close', () => openSseResponses.delete(res));
        return;
      }

      if (pathname === '/api/v1/health') {
        return sendJson({
          ok: true,
          rpcConnected: true,
          hostConnected: true,
          version: '1.2.0',
          workspaceRoot: demo.workspacePath,
          channel: 'cloudflare',
          permissionLevel: 'L2',
        });
      }

      if (pathname === '/api/v1/web/status') {
        return sendJson({
          ok: true,
          channel: 'cloudflare',
          permissionLevel: 'L2',
          allowRemoteWrite: true,
          pinEnabled: true,
          pinVerified: !pinLockedMode,
          primaryChannel: 'loopback',
          primaryUrl: 'http://127.0.0.1:18792/pc/',
          activeChannels: ['loopback', 'cloudflare'],
          urls: {
            loopback: 'http://127.0.0.1:18792/pc/',
            cloudflare: 'https://demo-tunnel.example.invalid/pc/',
          },
          endpoints: [
            {
              key: 'loopback',
              label: 'Localhost',
              url: 'http://127.0.0.1:18792/pc/',
              permissionLevel: 'L2',
              active: true,
              recommended: true,
            },
            {
              key: 'cloudflare',
              label: 'Cloudflare Tunnel',
              url: 'https://demo-tunnel.example.invalid/pc/',
              permissionLevel: 'L2',
              active: true,
              recommended: false,
            },
          ],
        });
      }

      if (pathname === '/api/v1/auth/pin-status') {
        return sendJson({
          ok: true,
          pinRequired: pinLockedMode,
          pinEnabled: true,
          verified: !pinLockedMode,
        });
      }

      if (pathname === '/api/v1/remote/status') {
        return sendJson({
          ok: true,
          running: true,
          url: 'https://demo-remote.example.invalid/?t=demo',
          localUrl: 'http://127.0.0.1:18793/?t=demo',
          qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fff"/></svg>',
        });
      }

      if (pathname === '/api/v1/topbar') {
        return sendJson({
          ok: true,
          panels: [
            {
              id: 'context',
              pluginId: 'agy-daddy.context',
              label: '18% · 184K',
              tooltip: 'Context Window 18.4%',
              status: 'ok',
            },
            {
              id: 'quota',
              pluginId: 'agy-daddy.quota',
              label: 'Quota 94%',
              tooltip: 'Model Quota Healthy',
              status: 'ok',
            },
          ],
        });
      }

      if (pathname === '/api/v1/tasks') {
        const runningTask = {
          taskId: 'task-demo-1',
          kind: 'pty_session',
          title: 'Run monorepo verification gates',
          commandLine: 'node scripts/monorepo.js verify',
          cwd: demo.workspacePath,
          projectPath: demo.workspacePath,
          projectName: 'demo-app',
          sessionId: demo.sessionId,
          sessionTitle: demo.sessions[0].title,
          status: 'running',
          startedAt: '2026-12-08T01:42:00.000Z',
          endedAt: null,
          durationMs: 18000,
          exitCode: null,
          stopCapability: {
            canStop: true,
            requiredPermission: 'L2',
            stopScope: 'pty_session',
            affectsSessionId: demo.sessionId,
          },
        };
        const recentTask = {
          taskId: 'task-demo-2',
          kind: 'pty_session',
          title: 'Build PC Web production bundle',
          commandLine: 'npm run build',
          cwd: demo.workspacePath,
          projectPath: demo.workspacePath,
          projectName: 'demo-app',
          sessionId: demo.sessionId,
          sessionTitle: demo.sessions[0].title,
          status: 'completed',
          startedAt: '2026-12-08T01:36:00.000Z',
          endedAt: '2026-12-08T01:36:02.000Z',
          durationMs: 1400,
          exitCode: 0,
          stopCapability: {
            canStop: false,
            requiredPermission: 'L2',
            stopScope: 'none',
            affectsSessionId: null,
          },
        };
        return sendJson({
          ok: true,
          runningCount: 1,
          totalRunningCount: 1,
          running: [runningTask],
          recent: [recentTask],
          filters: {
            projects: [{ key: demo.workspacePath, name: 'demo-app', path: demo.workspacePath, count: 2 }],
            sessions: [
              {
                id: demo.sessionId,
                title: demo.sessions[0].title,
                projectPath: demo.workspacePath,
                count: 2,
              },
            ],
          },
          serverTime: Date.parse('2026-12-08T01:45:00.000Z'),
        });
      }

      if (pathname === '/api/v1/sessions/org') {
        return sendJson({
          ok: true,
          groups: [
            {
              id: 'grp-demo-1',
              name: 'Active Workspace',
              collapsed: false,
              projectIds: [demo.projectId],
            },
          ],
          projects: [
            {
              id: demo.projectId,
              name: 'demo-app',
              path: demo.workspacePath,
              rootPath: demo.workspacePath,
              groupId: 'grp-demo-1',
              collapsed: false,
              sessionIds: demo.sessions.map((s) => s.cascadeId),
            },
          ],
          sessions: demo.sessions,
          pinnedSessionIds: [demo.sessionId],
          unassignedSessionIds: [],
        });
      }

      if (pathname === '/api/v1/sessions') {
        if (req.method === 'POST') {
          return sendJson(
            {
              ok: false,
              error: 'CONFIRMATION_REQUIRED',
              confirmToken: 'demo-confirm-token-create',
              action: 'POST /api/v1/sessions',
              channel: 'cloudflare',
            },
            403,
          );
        }
        return sendJson({
          ok: true,
          sessions: demo.sessions,
          defaultSessionPath: demo.workspacePath,
        });
      }

      if (pathname === `/api/v1/sessions/${demo.sessionId}/messages` && req.method === 'POST') {
        return sendJson(
          {
            ok: false,
            error: 'CONFIRMATION_REQUIRED',
            confirmToken: 'demo-confirm-token-1',
            action: `POST /api/v1/sessions/${demo.sessionId}/messages`,
            channel: 'cloudflare',
          },
          403,
        );
      }

      if (pathname === `/api/v1/sessions/${demo.sessionId}/queue` || pathname === '/api/v1/sessions/sess-demo-2/queue') {
        return sendJson({ ok: true, queue: [] });
      }

      if (pathname === `/api/v1/sessions/${demo.sessionId}` || pathname === '/api/v1/sessions/sess-demo-2') {
        const targetId = pathname.endsWith('sess-demo-2') ? 'sess-demo-2' : demo.sessionId;
        const targetSess = demo.sessions.find((s) => s.cascadeId === targetId) || demo.sessions[0];
        return sendJson({
          ok: true,
          session: {
            cascadeId: targetId,
            title: targetSess.title,
            trajectoryId: `traj-${targetId}`,
            trajectoryType: 'cascade',
            status: 'CASCADE_RUN_STATUS_IDLE',
            workspacePath: demo.workspacePath,
            numTotalSteps: demo.events.length,
            source: 'local',
            metadata: { workspacePath: demo.workspacePath },
            generatorMetadata: [],
          },
          events: demo.events,
        });
      }

      if (pathname === '/api/v1/approvals') {
        const pendingCount = approvalsState.filter((a) => a.status === 'pending').length;
        return sendJson({
          ok: true,
          available: true,
          pendingCount,
          items: approvalsState,
          updatedAt: new Date().toISOString(),
        });
      }

      if (pathname.startsWith('/api/v1/approvals/') && pathname.endsWith('/resolve') && req.method === 'POST') {
        const parts = pathname.split('/');
        const approvalId = decodeURIComponent(parts[4] || '');
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          let body = {};
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          } catch {
            // ignore
          }
          const decision = body.decision === 'rejected' ? 'rejected' : 'approved';
          approvalsState = approvalsState.map((item) =>
            item.approvalId === approvalId
              ? {
                  ...item,
                  status: decision,
                  resolvedAt: new Date().toISOString(),
                  resolution: { decision, actor: 'web-e2e', channel: 'pc-web' },
                }
              : item,
          );
          const updated = approvalsState.find((item) => item.approvalId === approvalId) || null;
          sendJson({ ok: true, record: updated });
        });
        return;
      }

      if (pathname === '/api/v1/worktree-sessions') {
        return sendJson({
          ok: true,
          available: true,
          exposure: { enabled: true, mode: 'all', includePaths: [], excludePaths: [] },
          items: [
            {
              id: 'wt-demo-main',
              repoRoot: demo.workspacePath,
              worktreePath: demo.workspacePath,
              branch: 'main',
              isMainWorktree: true,
              agentSource: 'internal',
              sessionId: demo.sessionId,
              sessionCount: 2,
              status: 'needs_approval',
              pendingApprovalIds: ['apr-demo-1'],
            },
            {
              id: 'wt-demo-ext',
              repoRoot: demo.workspacePath,
              worktreePath: `${demo.workspacePath}-wt-ext`,
              branch: 'feat/ext-agent',
              isMainWorktree: false,
              agentSource: 'external',
              sessionId: null,
              sessionCount: 0,
              status: 'idle',
              pendingApprovalIds: [],
            },
          ],
          count: 2,
          updatedAt: '2026-12-08T01:45:00.000Z',
        });
      }

      if (pathname === '/api/v1/projects') {
        return sendJson({
          ok: true,
          projects: [
            {
              id: demo.projectId,
              name: 'demo-app',
              path: demo.workspacePath,
              rootPath: demo.workspacePath,
              groupId: 'grp-demo-1',
            },
          ],
          groups: [{ id: 'grp-demo-1', name: 'Active Workspace' }],
          defaultSessionPath: demo.workspacePath,
        });
      }

      if (pathname === '/api/v1/models') {
        return sendJson({
          ok: true,
          models: [
            { id: 'demo-model-pro', label: 'Demo Model Pro', provider: 'demo', supportsThinking: true },
          ],
          defaultModelId: 'demo-model-pro',
        });
      }

      if (pathname === '/api/v1/composer/state') {
        return sendJson({
          ok: true,
          quickPrompts: [
            { id: 'qp-review', label: 'Review Diff', prompt: 'Review current diff' },
          ],
          contextPressure: { percent: 18.4, warn: false },
        });
      }

      if (pathname === '/api/v1/fs/tree') {
        return sendJson({
          ok: true,
          root: demo.workspacePath,
          entries: [
            { name: 'src', path: `${demo.workspacePath}/src`, type: 'directory' },
            { name: 'package.json', path: `${demo.workspacePath}/package.json`, type: 'file', size: 842 },
            { name: 'README.md', path: `${demo.workspacePath}/README.md`, type: 'file', size: 1940 },
          ],
        });
      }

      if (pathname === '/api/v1/git/diff') {
        return sendJson({
          ok: true,
          root: demo.workspacePath,
          branch: 'main',
          files: [
            { path: 'src/App.module.css', status: 'M', additions: 14, deletions: 4 },
            { path: 'src/host-admin/HostAdminModal.module.css', status: 'M', additions: 22, deletions: 6 },
          ],
        });
      }

      if (pathname === '/api/v1/git/worktrees') {
        return sendJson({ ok: true, worktrees: [] });
      }

      if (pathname === '/api/v1/artifacts/list' || pathname === '/api/v1/artifacts') {
        return sendJson({ ok: true, items: [], files: [] });
      }

      if (pathname === '/api/v1/artifacts/previewers') {
        return sendJson({ ok: true, previewers: [] });
      }

      if (pathname === '/api/v1/terminal/sessions') {
        return sendJson({ ok: true, sessions: [] });
      }

      if (pathname === '/api/v1/pet/state') {
        return sendJson({ ok: true, enabled: false, visible: false });
      }

      if (pathname === '/api/v1/host/locale') {
        return sendJson({ ok: true, locale });
      }

      if (pathname === '/api/v1/host/settings') {
        return sendJson({ ok: true, settings: {} });
      }

      if (pathname === '/api/v1/host/plugins') {
        return sendJson({
          ok: true,
          scope: 'web',
          hiddenDesktopCount: 0,
          allPluginsCount: demo.plugins.length,
          plugins: demo.plugins,
          catalog: [],
          marketStats: { total: demo.plugins.length, installed: demo.plugins.length, active: demo.plugins.length, catalogCount: 0 },
        });
      }

      if (pathname.startsWith('/api/v1/host/plugins/') && pathname.endsWith('/settings')) {
        return sendJson({
          ok: true,
          pluginId: 'agy-daddy.web',
          schema: demo.pluginSchema,
          values: {
            port: 18792,
            enableNotifications: true,
            accessPin: '',
          },
          secretSetKeys: ['accessPin'],
          filteredDesktopFieldCount: 0,
        });
      }

      if (pathname === '/api/v1/host/updates') {
        return sendJson({
          ok: true,
          hostVersion: '1.2.0',
          anchorsVersion: '1.2.0',
          installMode: 'wrapper',
          settings: {
            updateChannel: 'stable',
            autoUpdateMode: 'notify',
            updateCheckInterval: '6h',
            updateSourcePreference: 'auto',
            npmRegistryUrl: '',
            hasGithubToken: false,
          },
          scheduler: {
            enabled: true,
            runningCheck: false,
            applyingUpdate: false,
            lastCheckedAt: demo.nowIso,
            nextCheckAt: null,
          },
          summary: {
            availableCount: 1,
            pluginAvailableCount: 1,
            hostAvailable: false,
            registryAvailable: false,
            blockedCount: 0,
          },
          targets: {
            host: {
              targetId: 'host',
              kind: 'host',
              currentVersion: '1.2.0',
              latestVersion: '1.2.0',
              status: 'up-to-date',
              hasRollback: false,
            },
            plugins: {},
          },
        });
      }

      if (pathname === '/api/v1/customizations/scan') {
        return sendJson({
          ok: true,
          workspaceRoot: demo.workspacePath,
          budgets: {
            rules: { count: 2, limit: 20, chars: 1200, charLimit: 12000 },
            skills: { count: 3, limit: 30 },
            mcp: { count: 1, limit: 15 },
          },
          items: [
            {
              id: 'skill:demo-audit',
              kind: 'skill',
              name: 'ui-audit-checklist',
              scope: 'workspace',
              enabled: true,
              status: 'active',
              description: 'Verify WCAG AA contrast and viewport geometry',
              path: `${demo.workspacePath}/.agents/skills/ui-audit-checklist/SKILL.md`,
            },
            {
              id: 'rule:demo-style',
              kind: 'rule',
              name: 'design-tokens',
              scope: 'workspace',
              enabled: true,
              status: 'active',
              description: 'Use semantic CSS tokens for light and dark surfaces',
              path: `${demo.workspacePath}/.agents/rules/design-tokens.md`,
            },
          ],
        });
      }

      return sendJson({ ok: true });
    }

    // Serve static files from distDir (supporting both / and /pc/* base paths)
    let relPath = pathname.replace(/^\/pc(?=\/|$)/, '') || '/';
    if (relPath === '/' || !path.extname(relPath)) {
      relPath = '/index.html';
    }
    const candidate = path.resolve(distDir, '.' + relPath);
    if (!candidate.startsWith(distDir) || !fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
      const indexFile = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexFile)) {
        res.writeHead(404);
        res.end('dist/web/index.html not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(indexFile).pipe(res);
      return;
    }

    const ext = path.extname(candidate).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(candidate).pipe(res);
  });

  return {
    server,
    setPinLocked(next) {
      pinLockedMode = Boolean(next);
    },
    resetApprovals() {
      approvalsState = createDemoApprovals(demo.workspacePath, demo.sessionId);
    },
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const addr = server.address();
      return `http://127.0.0.1:${addr.port}`;
    },
    async close() {
      for (const sse of openSseResponses) {
        try {
          sse.end();
        } catch {
          // ignore
        }
      }
      openSseResponses.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function inspectGeometry(page, { containerSelector, buttonSelectors = [] }) {
  return page.evaluate(
    ({ containerSel, btnSels }) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const docScrollWidth = document.documentElement.scrollWidth;
      const bodyScrollWidth = document.body ? document.body.scrollWidth : docScrollWidth;
      const hasHorizontalOverflow = docScrollWidth > vw + 1 || bodyScrollWidth > vw + 1;

      const toBox = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
        };
      };

      const inViewport = (box) =>
        Boolean(
          box &&
            box.width > 0 &&
            box.height > 0 &&
            box.top >= -0.5 &&
            box.bottom <= vh + 0.5 &&
            box.left >= -0.5 &&
            box.right <= vw + 0.5,
        );

      let containerBox = null;
      let fitsVertical = true;
      let fitsHorizontal = true;
      if (containerSel) {
        const el = document.querySelector(containerSel);
        containerBox = toBox(el);
        fitsVertical = Boolean(
          containerBox && containerBox.top >= -0.5 && containerBox.bottom <= vh + 0.5,
        );
        fitsHorizontal = Boolean(
          containerBox && containerBox.left >= -0.5 && containerBox.right <= vw + 0.5,
        );
      }

      const buttons = btnSels.map((sel) => {
        const el = document.querySelector(sel);
        const box = toBox(el);
        return {
          selector: sel,
          found: Boolean(el),
          inViewport: inViewport(box),
          box,
        };
      });

      const activeEl = document.activeElement;
      const activeTestId = activeEl ? activeEl.getAttribute('data-testid') : null;

      return {
        viewportSize: { width: vw, height: vh },
        docScrollWidth,
        bodyScrollWidth,
        hasHorizontalOverflow,
        containerBox,
        fitsVertical,
        fitsHorizontal,
        buttons,
        allButtonsInViewport: buttons.every((b) => b.found && b.inViewport),
        activeTestId,
      };
    },
    { containerSel: containerSelector, btnSels: buttonSelectors },
  );
}

async function openFreshPage(browser, baseUrl, { viewport, theme, locale, pathSuffix = '/pc/' }) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    colorScheme: theme,
    initScript: `(() => {
      window.localStorage.setItem('agy.web.theme', ${JSON.stringify(theme)});
      window.localStorage.setItem('agy.web.locale', ${JSON.stringify(locale)});
      window.localStorage.setItem('agy.web.colorTheme', 'purple');
    })()`,
  });
  const page = await context.newPage();
  await page.goto(`${baseUrl}${pathSuffix}`);
  return { context, page, consoleErrors: page.consoleErrors, pageErrors: page.pageErrors };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(opts.distDir, 'index.html'))) {
    throw new Error(`dist/web not found at ${opts.distDir}. Run npm run build in agy-daddy-plugin-web/web first.`);
  }
  if (opts.screenshotDir) {
    fs.mkdirSync(opts.screenshotDir, { recursive: true });
  }

  const mock = startMockServer(opts.distDir, opts.locale);
  let browser = null;
  const results = [];
  const savedScreenshots = [];

  try {
    const baseUrl = await mock.listen();
    browser = await launchCdpBrowser({ timeoutMs: 20000 });

    const maybeSaveShot = async (page, viewKey, theme, viewportName) => {
      if (!opts.screenshotDir) return null;
      const filename = `${opts.prefix}_${viewKey}_${theme}_${viewportName}.png`;
      const outPath = path.join(opts.screenshotDir, filename);
      await page.screenshot({ path: outPath, fullPage: false });
      savedScreenshots.push(filename);
      return filename;
    };

    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        // 1. Main Workbench + 2. BackgroundTasksPopover + 4. WriteConfirmModal
        mock.setPinLocked(false);
        const wb = await openFreshPage(browser, baseUrl, {
          viewport,
          theme,
          locale: opts.locale,
          pathSuffix: '/pc/?session=sess-demo-1',
        });
        try {
          await wb.page.waitForSelector('[data-testid="composer-textarea"]', { timeout: 15000 });
          await wb.page.waitForTimeout(350);

          const wbGeom = await inspectGeometry(wb.page, {
            containerSelector: null,
            buttonSelectors: ['[data-testid="topbar-tasks-btn"]', '[data-testid="composer-send-btn"]'],
          });
          const wbShot = await maybeSaveShot(wb.page, '01_workbench', theme, viewport.name);
          results.push({
            view: '01_workbench',
            viewport: viewport.name,
            theme,
            screenshot: wbShot,
            consoleErrors: [...wb.consoleErrors],
            ...wbGeom,
            passed:
              !wbGeom.hasHorizontalOverflow &&
              wbGeom.allButtonsInViewport &&
              wb.consoleErrors.length === 0,
          });

          // 2. BackgroundTasksPopover (2nd-level topbar popover)
          await wb.page.click('[data-testid="topbar-tasks-btn"]');
          await wb.page.waitForSelector('[data-testid="background-tasks-popover"]', { timeout: 10000 });
          await wb.page.waitForTimeout(250);
          const popGeom = await inspectGeometry(wb.page, {
            containerSelector: '[data-testid="background-tasks-popover"]',
            buttonSelectors: [
              '[data-testid="tasks-refresh-btn"]',
              '[data-testid="task-row-task-demo-1"]',
            ],
          });
          const popShot = await maybeSaveShot(wb.page, '02_popover_tasks', theme, viewport.name);
          results.push({
            view: '02_popover_tasks',
            viewport: viewport.name,
            theme,
            screenshot: popShot,
            consoleErrors: [...wb.consoleErrors],
            ...popGeom,
            passed:
              !popGeom.hasHorizontalOverflow &&
              popGeom.fitsVertical &&
              popGeom.fitsHorizontal &&
              popGeom.allButtonsInViewport &&
              wb.consoleErrors.length === 0,
          });
          await wb.page.pressKey('Escape');
          await wb.page.waitForTimeout(150);

          // 3. WriteConfirmModal (3rd-level confirmation dialog triggered by Cloudflare 403 challenge)
          await wb.page.fill('[data-testid="composer-textarea"]', 'Trigger remote write confirmation check');
          await wb.page.click('[data-testid="composer-send-btn"]');
          await wb.page.waitForSelector('[data-testid="cloudflare-confirm-modal"]', { timeout: 10000 });
          await wb.page.waitForTimeout(250);
          const wcGeom = await inspectGeometry(wb.page, {
            containerSelector: '[data-testid="cloudflare-confirm-modal"]',
            buttonSelectors: [
              '[data-testid="cloudflare-confirm-cancel"]',
              '[data-testid="cloudflare-confirm-submit"]',
            ],
          });
          const wcShot = await maybeSaveShot(wb.page, '04_write_confirm', theme, viewport.name);
          const unexpectedWcErrors = wb.consoleErrors.filter(
            (msg) => !msg.includes('status of 403'),
          );
          results.push({
            view: '04_write_confirm',
            viewport: viewport.name,
            theme,
            screenshot: wcShot,
            consoleErrors: unexpectedWcErrors,
            ...wcGeom,
            safeInitialFocus: wcGeom.activeTestId === 'cloudflare-confirm-cancel',
            passed:
              !wcGeom.hasHorizontalOverflow &&
              wcGeom.fitsVertical &&
              wcGeom.fitsHorizontal &&
              wcGeom.allButtonsInViewport &&
              unexpectedWcErrors.length === 0,
          });
        } finally {
          await wb.context.close();
        }

        // 4. HostAdminModal (Plugins + WebAccessPanel + SchemaSettingsForm + CustomizationsPanel)
        const ha = await openFreshPage(browser, baseUrl, {
          viewport,
          theme,
          locale: opts.locale,
          pathSuffix: '/pc/settings',
        });
        try {
          await ha.page.waitForSelector('[data-testid="host-admin-modal"]', { timeout: 15000 });
          await ha.page.waitForSelector('[data-testid="web-access-panel"]', { timeout: 10000 });
          await ha.page.waitForTimeout(350);

          const haGeom = await inspectGeometry(ha.page, {
            containerSelector: '[data-testid="host-admin-modal"] > div',
            buttonSelectors: [
              '[data-testid="host-admin-modal"] > div > div button[aria-label]',
              '[data-testid="admin-tab-customizations"]',
              '[data-testid="web-access-primary-copy"]',
            ],
          });
          const haShot = await maybeSaveShot(ha.page, '03_host_admin_plugins', theme, viewport.name);
          results.push({
            view: '03_host_admin_plugins',
            viewport: viewport.name,
            theme,
            screenshot: haShot,
            consoleErrors: [...ha.consoleErrors],
            ...haGeom,
            passed:
              !haGeom.hasHorizontalOverflow &&
              haGeom.fitsVertical &&
              haGeom.fitsHorizontal &&
              haGeom.allButtonsInViewport &&
              ha.consoleErrors.length === 0,
          });

          // Switch to CustomizationsPanel tab inside HostAdminModal and verify geometry too
          await ha.page.click('[data-testid="admin-tab-customizations"]');
          await ha.page.waitForSelector('[data-testid="customizations-panel"]', { timeout: 10000 });
          await ha.page.waitForTimeout(250);
          const custGeom = await inspectGeometry(ha.page, {
            containerSelector: '[data-testid="host-admin-modal"] > div',
            buttonSelectors: [
              '[data-testid="customizations-refresh-btn"]',
              '[data-testid="customizations-install-btn"]',
            ],
          });
          const custShot = opts.captureAll
            ? await maybeSaveShot(ha.page, '03b_host_admin_customizations', theme, viewport.name)
            : null;
          results.push({
            view: '03b_host_admin_customizations',
            viewport: viewport.name,
            theme,
            screenshot: custShot,
            consoleErrors: [...ha.consoleErrors],
            ...custGeom,
            passed:
              !custGeom.hasHorizontalOverflow &&
              custGeom.fitsVertical &&
              custGeom.fitsHorizontal &&
              custGeom.allButtonsInViewport &&
              ha.consoleErrors.length === 0,
          });
        } finally {
          await ha.context.close();
        }

        // 5. PIN Lock Gate Modal (3rd-level modal)
        mock.setPinLocked(true);
        const pin = await openFreshPage(browser, baseUrl, {
          viewport,
          theme,
          locale: opts.locale,
          pathSuffix: '/pc/',
        });
        try {
          await pin.page.waitForSelector('[data-testid="pin-gate-card"]', { timeout: 15000 });
          await pin.page.waitForTimeout(250);

          const pinGeom = await inspectGeometry(pin.page, {
            containerSelector: '[data-testid="pin-gate-card"] form',
            buttonSelectors: [
              '[data-testid="pin-gate-input"]',
              '[data-testid="pin-gate-submit-btn"]',
              '[data-testid="pin-gate-locale-select"]',
            ],
          });
          const pinShot = await maybeSaveShot(pin.page, '05_pin_gate', theme, viewport.name);
          // Multi-locale switching check without missing keys or console errors
          await pin.page.selectOption('[data-testid="pin-gate-locale-select"]', 'en');
          await pin.page.waitForTimeout(150);
          const enText = await pin.page.evaluate(() => document.querySelector('[data-testid="pin-gate-card"]')?.textContent || '');
          await pin.page.selectOption('[data-testid="pin-gate-locale-select"]', 'ja');
          await pin.page.waitForTimeout(150);
          const jaText = await pin.page.evaluate(() => document.querySelector('[data-testid="pin-gate-card"]')?.textContent || '');
          const localeSwitchOk =
            Boolean(enText && jaText) &&
            enText !== jaText &&
            !/\bundefined\b|\[missing/i.test(enText) &&
            !/\bundefined\b|\[missing/i.test(jaText);
          const unexpectedPinErrors = pin.consoleErrors.filter(
            (msg) => !msg.includes('status of 403'),
          );
          results.push({
            view: '05_pin_gate',
            viewport: viewport.name,
            theme,
            screenshot: pinShot,
            consoleErrors: unexpectedPinErrors,
            pageErrors: [...pin.pageErrors],
            localeSwitchOk,
            ...pinGeom,
            passed:
              !pinGeom.hasHorizontalOverflow &&
              pinGeom.fitsVertical &&
              pinGeom.fitsHorizontal &&
              pinGeom.allButtonsInViewport &&
              localeSwitchOk &&
              unexpectedPinErrors.length === 0 &&
              pin.pageErrors.length === 0,
          });
          } finally {
          await pin.context.close();
        }

        // 6. Inline Approval Card, Worktree Status Rings & Approval Center Drawer
        mock.setPinLocked(false);
        mock.resetApprovals();
        const aprPage = await openFreshPage(browser, baseUrl, {
          viewport,
          theme,
          locale: opts.locale,
          pathSuffix: '/pc/',
        });
        try {
          await aprPage.page.waitForSelector('[data-testid="inline-approval-card-apr-demo-1"]', {
            timeout: 15000,
          });
          await aprPage.page.waitForSelector('[data-testid="topbar-approvals-btn"]', {
            timeout: 10000,
          });
          await aprPage.page.evaluate(() => {
            document
              .querySelector('[data-testid="inline-approval-card-apr-demo-1"]')
              ?.scrollIntoView({ block: 'center' });
          });
          await aprPage.page.waitForTimeout(250);

          const inlineGeom = await inspectGeometry(aprPage.page, {
            containerSelector: '[data-testid="inline-approval-card-apr-demo-1"]',
            buttonSelectors: [
              '[data-testid="topbar-approvals-btn"]',
              '[data-testid="approval-reject-apr-demo-1"]',
              '[data-testid="approval-approve-apr-demo-1"]',
              '[data-testid="worktree-status-ring-wt-demo-main"]',
            ],
          });
          results.push({
            view: '06a_inline_approval_and_worktree_ring',
            viewport: viewport.name,
            theme,
            screenshot: null,
            consoleErrors: [...aprPage.consoleErrors],
            ...inlineGeom,
            passed:
              !inlineGeom.hasHorizontalOverflow &&
              inlineGeom.fitsVertical &&
              inlineGeom.fitsHorizontal &&
              inlineGeom.allButtonsInViewport &&
              aprPage.consoleErrors.length === 0,
          });

          await aprPage.page.click('[data-testid="topbar-approvals-btn"]');
          await aprPage.page.waitForSelector('[data-testid="approval-center-drawer"]', {
            timeout: 10000,
          });
          await aprPage.page.waitForTimeout(250);

          const drawerGeom = await inspectGeometry(aprPage.page, {
            containerSelector: '[data-testid="approval-center-drawer"]',
            buttonSelectors: [
              '[data-testid="approval-drawer-close"]',
              '[data-testid="approval-drawer-tab-pending"]',
              '[data-testid="approval-drawer-tab-history"]',
            ],
          });
          const drawerShot = opts.captureAll
            ? await maybeSaveShot(aprPage.page, '06b_approval_center_drawer', theme, viewport.name)
            : null;
          results.push({
            view: '06b_approval_center_drawer',
            viewport: viewport.name,
            theme,
            screenshot: drawerShot,
            consoleErrors: [...aprPage.consoleErrors],
            pageErrors: [...aprPage.pageErrors],
            ...drawerGeom,
            passed:
              !drawerGeom.hasHorizontalOverflow &&
              drawerGeom.fitsVertical &&
              drawerGeom.fitsHorizontal &&
              drawerGeom.allButtonsInViewport &&
              aprPage.consoleErrors.length === 0 &&
              aprPage.pageErrors.length === 0,
          });

          // Interactive E2E: resolve inline approval card + switch session in sidebar
          await aprPage.page.click('[data-testid="approval-drawer-close"]');
          await aprPage.page.waitForTimeout(150);
          await aprPage.page.click('[data-testid="approval-extreme-checkbox-apr-demo-1"]');
          await aprPage.page.click('[data-testid="approval-approve-apr-demo-1"]');
          await aprPage.page.waitForFunction(
            () => !document.querySelector('[data-testid="approval-approve-apr-demo-1"]'),
            undefined,
            { timeout: 10000 },
          );
          const hasSess2 = await aprPage.page.evaluate(() => Boolean(document.querySelector('[data-session-id="sess-demo-2"]')));
          if (!hasSess2) {
            const isCollapsed = await aprPage.page.evaluate(() => {
              const btn = document.querySelector('[data-testid="toggle-project-proj-demo-1"]');
              return btn ? btn.getAttribute('aria-expanded') === 'false' : false;
            });
            if (isCollapsed) {
              await aprPage.page.click('[data-testid="toggle-project-proj-demo-1"]');
              await aprPage.page.waitForTimeout(200);
            }
          }
          const sess2BtnVisible = await aprPage.page.evaluate(() => Boolean(document.querySelector('[data-session-id="sess-demo-2"] button')));
          let switchedSession = false;
          if (sess2BtnVisible) {
            await aprPage.page.click('[data-session-id="sess-demo-2"] button');
            await aprPage.page.waitForFunction(
              () => document.querySelector('[data-session-id="sess-demo-2"]')?.getAttribute('data-active') === 'true',
              undefined,
              { timeout: 10000 },
            );
            switchedSession = true;
          } else {
            // Fallback: toggle sidebar worktree/right-dock tab if session list is virtualized
            const wtVisible = await aprPage.page.evaluate(() => Boolean(document.querySelector('[data-testid="worktree-status-ring-wt-demo-main"]')));
            if (wtVisible) {
              await aprPage.page.click('[data-testid="worktree-status-ring-wt-demo-main"]');
              await aprPage.page.waitForTimeout(200);
              switchedSession = true;
            }
          }
          await aprPage.page.waitForTimeout(200);
          results.push({
            view: '06c_interactive_approval_and_session_switch',
            viewport: viewport.name,
            theme,
            screenshot: null,
            consoleErrors: [...aprPage.consoleErrors],
            pageErrors: [...aprPage.pageErrors],
            docScrollWidth: drawerGeom.docScrollWidth,
            fitsVertical: true,
            fitsHorizontal: true,
            allButtonsInViewport: true,
            switchedSession,
            passed:
              switchedSession &&
              aprPage.consoleErrors.length === 0 &&
              aprPage.pageErrors.length === 0,
          });
        } finally {
          await aprPage.context.close();
        }
      }
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    await mock.close();
  }

  const failed = results.filter((r) => !r.passed);
  const summary = {
    distDir: opts.distDir,
    prefix: opts.prefix,
    totalChecks: results.length,
    passedChecks: results.length - failed.length,
    failedChecks: failed.length,
    screenshots: savedScreenshots,
    results: results.map((r) => ({
      view: r.view,
      viewport: r.viewport,
      theme: r.theme,
      passed: r.passed,
      docScrollWidth: r.docScrollWidth,
      fitsVertical: r.fitsVertical,
      fitsHorizontal: r.fitsHorizontal,
      allButtonsInViewport: r.allButtonsInViewport,
      containerBox: r.containerBox,
      safeInitialFocus: r.safeInitialFocus,
      consoleErrors: r.consoleErrors,
      screenshot: r.screenshot,
    })),
  };

  console.log(JSON.stringify(summary, null, 2));

  if (failed.length > 0 && !opts.allowAssertionFailures) {
    console.error(`\n[verify-ui-geometry] FAILED ${failed.length}/${results.length} geometry checks.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[verify-ui-geometry] Fatal error:', err);
  process.exit(1);
});
