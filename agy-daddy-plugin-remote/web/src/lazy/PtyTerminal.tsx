import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useI18n } from '../i18n';
import {
  api,
  ensureCloudflareWriteAuthorization,
  getApiBaseOrigin,
  getPinSessionToken
} from '../store/api';
import type { PermissionLevel, PtySessionInfo } from '../types';
import styles from './lazy.module.css';

interface PtyTerminalProps {
  rootPath: string;
  worktreeId?: string | null;
  worktreeBranch?: string | null;
  sessionId: string;
  permissionLevel: PermissionLevel;
  channel?: string;
  token: string;
  onShowToast?: (msg: string) => void;
}

interface PtyTab {
  id: string;
  title: string;
  hibernated: boolean;
  lastActiveAt: number;
}

const VIRTUAL_KEYS: Array<{ label: string; data: string }> = [
  { label: 'Esc', data: '\x1b' },
  { label: 'Tab', data: '\t' },
  { label: 'Ctrl+C', data: '\x03' },
  { label: 'Ctrl+D', data: '\x04' },
  { label: '↑', data: '\x1b[A' },
  { label: '↓', data: '\x1b[B' },
  { label: '/', data: '/' },
  { label: '-', data: '-' }
];

const HIBERNATE_IDLE_MS = 60_000;

function normalizeComparableCwd(raw: string | null | undefined): string {
  let text = String(raw || '').trim();
  if (/^file:\/\//i.test(text)) {
    text = text.replace(/^file:\/\//i, '');
    try {
      text = decodeURIComponent(text);
    } catch {}
  }
  return text.replace(/\\/g, '/').replace(/\/+$/, '');
}

function buildPtyWsBaseUrl(): string {
  const apiOrigin = getApiBaseOrigin();
  if (apiOrigin) {
    try {
      const parsed = new URL(apiOrigin);
      const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${parsed.host}`;
    } catch {}
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

export function deriveClientWorktreeKey(rootPath: string): string {
  const norm = normalizeComparableCwd(rootPath);
  if (!norm) return 'wt_default';
  let hash = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `wt_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function makeDefaultSlotId(nsKey: string, seq = 1): string {
  return `pty-${nsKey}-${seq}`;
}

export default function PtyTerminal({
  rootPath,
  worktreeId,
  worktreeBranch,
  permissionLevel,
  channel,
  token,
  onShowToast
}: PtyTerminalProps) {
  const { t } = useI18n();
  const normRoot = useMemo(() => normalizeComparableCwd(rootPath), [rootPath]);
  const nsKey = useMemo(
    () => (worktreeId && worktreeId.trim() ? worktreeId.trim() : deriveClientWorktreeKey(normRoot)),
    [worktreeId, normRoot]
  );

  const [tabsByNs, setTabsByNs] = useState<Record<string, PtyTab[]>>({});
  const [activeTabByNs, setActiveTabByNs] = useState<Record<string, string>>({});
  const [connState, setConnState] = useState<'connecting' | 'open' | 'closed'>('closed');
  const [readyNsKey, setReadyNsKey] = useState<string>('');
  const [serverChannel, setServerChannel] = useState<string>(channel || '');
  const [confirmRequired, setConfirmRequired] = useState<boolean>(channel === 'cloudflare');
  const [runtimeUnavailable, setRuntimeUnavailable] = useState<string>('');
  const [authNeeded, setAuthNeeded] = useState<boolean>(false);
  const [reconnectNonce, setReconnectNonce] = useState<number>(0);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<{ write: (data: string) => void; dispose: () => void } | null>(null);
  const authRetryDoneRef = useRef<boolean>(false);

  const isL2 = permissionLevel === 'L2';
  const effectiveChannel = serverChannel || channel || '';
  const needsCfConfirm = confirmRequired || effectiveChannel === 'cloudflare';

  const tabs = useMemo(() => {
    const existing = tabsByNs[nsKey];
    if (existing && existing.length > 0) return existing;
    return [
      {
        id: makeDefaultSlotId(nsKey, 1),
        title: t('pty.tabTitle', { n: 1 }),
        hibernated: false,
        lastActiveAt: Date.now()
      }
    ];
  }, [tabsByNs, nsKey, t]);

  const activeTabId = useMemo(() => {
    const cur = activeTabByNs[nsKey];
    if (cur && tabs.some((tab) => tab.id === cur)) return cur;
    return tabs[0]?.id || makeDefaultSlotId(nsKey, 1);
  }, [activeTabByNs, nsKey, tabs]);

  // Fetch existing remote PTY sessions strictly scoped to current rootPath / worktree
  useEffect(() => {
    if (!isL2 || !normRoot) return;
    let canceled = false;
    setRuntimeUnavailable('');
    setAuthNeeded(false);
    authRetryDoneRef.current = false;
    api
      .listPtySessions(normRoot)
      .then((res) => {
        if (canceled) return;
        if (typeof res.channel === 'string' && res.channel) {
          setServerChannel(res.channel);
        }
        if (typeof res.confirmRequired === 'boolean') {
          setConfirmRequired(res.confirmRequired);
        } else if (res.channel === 'cloudflare') {
          setConfirmRequired(true);
        }
        if (res.runtimeAvailable === false) {
          setRuntimeUnavailable(res.unavailableReason || 'PYTHON_PTY_MISSING');
        } else {
          setRuntimeUnavailable('');
        }
        const list = Array.isArray(res.sessions) ? res.sessions : [];
        const matched = list.filter((s: PtySessionInfo) => {
          if (worktreeId && s.worktreeId) {
            return s.worktreeId === worktreeId;
          }
          const sCwd = normalizeComparableCwd(s.realCwd || s.cwd);
          return Boolean(sCwd && sCwd === normRoot);
        });
        if (matched.length > 0) {
          const nextTabs: PtyTab[] = matched.map((s, idx) => ({
            id: s.sessionId || s.id,
            title: t('pty.tabTitle', { n: idx + 1 }),
            hibernated: false,
            lastActiveAt: Date.now()
          }));
          setTabsByNs((prev) => ({ ...prev, [nsKey]: nextTabs }));
          setActiveTabByNs((prev) => ({ ...prev, [nsKey]: nextTabs[0].id }));
        } else {
          const defaultId = makeDefaultSlotId(nsKey, 1);
          setTabsByNs((prev) =>
            prev[nsKey]?.length
              ? prev
              : {
                  ...prev,
                  [nsKey]: [
                    {
                      id: defaultId,
                      title: t('pty.tabTitle', { n: 1 }),
                      hibernated: false,
                      lastActiveAt: Date.now()
                    }
                  ]
                }
          );
          setActiveTabByNs((prev) => (prev[nsKey] ? prev : { ...prev, [nsKey]: defaultId }));
        }
        setReadyNsKey(nsKey);
      })
      .catch(() => {
        if (!canceled) {
          setReadyNsKey(nsKey);
        }
      });
    return () => {
      canceled = true;
    };
  }, [isL2, normRoot, nsKey, worktreeId]);

  // Idle tab hibernation timer
  useEffect(() => {
    if (!isL2) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setTabsByNs((prev) => {
        const list = prev[nsKey];
        if (!list) return prev;
        let changed = false;
        const nextList = list.map((tab) => {
          if (tab.id !== activeTabId && !tab.hibernated && now - tab.lastActiveAt > HIBERNATE_IDLE_MS) {
            changed = true;
            return { ...tab, hibernated: true };
          }
          return tab;
        });
        return changed ? { ...prev, [nsKey]: nextList } : prev;
      });
    }, 15_000);
    return () => clearInterval(timer);
  }, [isL2, activeTabId, nsKey]);

  useEffect(() => {
    if (!isL2 || !normRoot || !activeTabId || !hostRef.current) return;
    if (readyNsKey !== nsKey || runtimeUnavailable) return;
    let disposed = false;
    let ro: ResizeObserver | null = null;
    let rafId: number | null = null;

    const mountTerm = async () => {
      try {
        let confirmTok = '';
        let confirmId = '';
        if (needsCfConfirm) {
          const authRes = await ensureCloudflareWriteAuthorization(undefined, '/ws/pty', {
            cwd: normRoot,
            sessionId: activeTabId
          });
          confirmTok = authRes.credential;
          confirmId = authRes.confirmId;
          if (disposed) return;
          if (!confirmTok) {
            setAuthNeeded(true);
            setConnState('closed');
            return;
          }
        }
        setAuthNeeded(false);

        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
          import('@xterm/xterm/css/xterm.css')
        ]);
        if (disposed || !hostRef.current) return;

        hostRef.current.innerHTML = '';
        const computedStyle = getComputedStyle(document.documentElement);
        const termBg = computedStyle.getPropertyValue('--ag-terminal-bg').trim() || undefined;
        const termFg = computedStyle.getPropertyValue('--ag-terminal-fg').trim() || undefined;
        const term = new Terminal({
          fontSize: 12,
          cursorBlink: true,
          theme: {
            background: termBg,
            foreground: termFg
          }
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(hostRef.current);
        try {
          fit.fit();
        } catch {}
        termRef.current = term;

        const safeCols = Math.max(20, Math.min(500, term.cols || 80));
        const safeRows = Math.max(8, Math.min(200, term.rows || 24));

        const params = new URLSearchParams({
          t: token,
          cols: String(safeCols),
          rows: String(safeRows),
          cwd: normRoot,
          sessionId: activeTabId
        });
        if (confirmTok) params.set('confirm', confirmTok);
        if (confirmId) params.set('confirmId', confirmId);
        const pinSession = getPinSessionToken();
        if (pinSession) params.set('pin_session', pinSession);

        setConnState('connecting');
        const wsBase = buildPtyWsBaseUrl();
        const ws = new WebSocket(`${wsBase}/ws/pty?${params.toString()}`);
        wsRef.current = ws;
        let everOpened = false;

        ws.onopen = () => {
          if (disposed) return;
          everOpened = true;
          authRetryDoneRef.current = false;
          setConnState('open');
          try {
            fit.fit();
          } catch {}
          const cols = Math.max(20, Math.min(500, term.cols || safeCols));
          const rows = Math.max(8, Math.min(200, term.rows || safeRows));
          ws.send(JSON.stringify({ type: 'resize', cols, rows }));
        };

        ws.onmessage = (ev) => {
          if (typeof ev.data === 'string') {
            term.write(ev.data);
          } else if (ev.data instanceof Blob) {
            ev.data.text().then((txt) => term.write(txt)).catch(() => {});
          }
        };

        ws.onclose = (ev) => {
          if (disposed) return;
          setConnState('closed');
          if (ev?.reason && ev.reason.includes('PTY_CWD_MISMATCH')) {
            const freshId = `pty-${nsKey}-${Date.now().toString(36)}`;
            onShowToast?.(t('pty.cwdMismatchRetry'));
            setTabsByNs((prev) => ({
              ...prev,
              [nsKey]: (prev[nsKey] || tabs).map((tab) =>
                tab.id === activeTabId ? { ...tab, id: freshId, lastActiveAt: Date.now() } : tab
              )
            }));
            setActiveTabByNs((prev) => ({ ...prev, [nsKey]: freshId }));
            return;
          }
          if (!everOpened && needsCfConfirm && confirmTok && !authRetryDoneRef.current) {
            authRetryDoneRef.current = true;
            setReconnectNonce((n) => n + 1);
          }
        };
        ws.onerror = () => {
          if (!disposed) {
            // Suppress transient toast if we are about to auto-retry stale Cloudflare session confirm token
            if (!everOpened && needsCfConfirm && confirmTok && !authRetryDoneRef.current) {
              return;
            }
            onShowToast?.(t('pty.wsError'));
          }
        };

        term.onData((data) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(data);
          }
        });

        const handleResize = () => {
          try {
            fit.fit();
            if (ws.readyState === WebSocket.OPEN) {
              const cols = Math.max(20, Math.min(500, term.cols || safeCols));
              const rows = Math.max(8, Math.min(200, term.rows || safeRows));
              ws.send(JSON.stringify({ type: 'resize', cols, rows }));
            }
          } catch {}
        };
        if (typeof requestAnimationFrame === 'function') {
          rafId = requestAnimationFrame(handleResize);
        }
        if (typeof ResizeObserver !== 'undefined' && hostRef.current) {
          ro = new ResizeObserver(handleResize);
          ro.observe(hostRef.current);
        }
      } catch {
        if (!disposed) {
          setConnState('closed');
          onShowToast?.(t('pty.wsError'));
        }
      }
    };

    void mountTerm();

    return () => {
      disposed = true;
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      ro?.disconnect();
      wsRef.current?.close();
      wsRef.current = null;
      termRef.current?.dispose();
      termRef.current = null;
    };
  }, [isL2, activeTabId, normRoot, nsKey, readyNsKey, runtimeUnavailable, needsCfConfirm, token, reconnectNonce]);

  if (!normRoot) {
    return <div className="ag-empty">{t('lazy.noWorkspace')}</div>;
  }

  if (!isL2) {
    return (
      <div className="ag-empty" data-testid="pty-l2-locked">
        {t('pty.l2Locked')}
      </div>
    );
  }

  const sendVirtualKey = (data: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  };

  const addTab = () => {
    const current = tabsByNs[nsKey] || tabs;
    const nextIdx = current.length + 1;
    const id = `pty-${nsKey}-${Date.now().toString(36)}`;
    setTabsByNs((prev) => ({
      ...prev,
      [nsKey]: [
        ...(prev[nsKey] || tabs),
        { id, title: t('pty.tabTitle', { n: nextIdx }), hibernated: false, lastActiveAt: Date.now() }
      ]
    }));
    setActiveTabByNs((prev) => ({ ...prev, [nsKey]: id }));
  };

  const selectTab = (id: string) => {
    setTabsByNs((prev) => ({
      ...prev,
      [nsKey]: (prev[nsKey] || tabs).map((tab) =>
        tab.id === id ? { ...tab, hibernated: false, lastActiveAt: Date.now() } : tab
      )
    }));
    setActiveTabByNs((prev) => ({ ...prev, [nsKey]: id }));
  };

  const sandboxDisplay = worktreeBranch ? `${worktreeBranch} · ${normRoot}` : normRoot;

  return (
    <div className={styles.pane} data-testid="pty-terminal">
      <div className={styles.ptySandboxBar} data-testid="pty-sandbox-capsule" title={normRoot}>
        <span className={styles.ptySandboxText}>
          {t('pty.sandboxLabel', { label: sandboxDisplay })}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {connState === 'closed' && !runtimeUnavailable && (
            <button
              type="button"
              className="ag-pill-btn"
              style={{ minHeight: 28, padding: '0 8px', fontSize: 11 }}
              data-testid="pty-reconnect-btn"
              onClick={() => {
                setAuthNeeded(false);
                authRetryDoneRef.current = false;
                setReconnectNonce((n) => n + 1);
              }}
            >
              {t('topbar.reconnect')}
            </button>
          )}
          <span className="ag-chip" style={{ flexShrink: 0 }}>
            {connState === 'open'
              ? t('pty.connected')
              : connState === 'connecting'
                ? t('pty.connecting')
                : t('pty.disconnected')}
          </span>
        </div>
      </div>

      <div className={styles.termTabs} data-hscroll="1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            style={{ minHeight: 44 }}
            className={`ag-pill-btn ${tab.id === activeTabId ? 'ag-pill-btn-primary' : ''}`}
            onClick={() => selectTab(tab.id)}
          >
            {tab.title}
            {tab.hibernated ? ` (${t('pty.hibernated')})` : ''}
          </button>
        ))}
        <button
          type="button"
          className="ag-pill-btn"
          style={{ minWidth: 44, minHeight: 44 }}
          onClick={addTab}
          aria-label="+"
        >
          +
        </button>
      </div>

      {runtimeUnavailable ? (
        <div className="ag-empty" data-testid="pty-runtime-unavailable">
          {runtimeUnavailable}
        </div>
      ) : authNeeded ? (
        <div className="ag-empty" data-testid="pty-auth-needed">
          <div>{t('store.l2ConfirmHint')}</div>
          <button
            type="button"
            className="ag-pill-btn ag-pill-btn-primary"
            style={{ marginTop: 10, minHeight: 40 }}
            data-testid="pty-authorize-btn"
            onClick={() => {
              setAuthNeeded(false);
              authRetryDoneRef.current = false;
              setReconnectNonce((n) => n + 1);
            }}
          >
            {t('common.confirm')}
          </button>
        </div>
      ) : (
        <div ref={hostRef} className={styles.termHost} data-hscroll="1" />
      )}

      <div className={styles.vkeyBar} data-hscroll="1" data-testid="pty-virtual-keys">
        {VIRTUAL_KEYS.map((k) => (
          <button
            key={k.label}
            type="button"
            className={styles.vkey}
            onClick={() => sendVirtualKey(k.data)}
          >
            {k.label}
          </button>
        ))}
      </div>
    </div>
  );
}
