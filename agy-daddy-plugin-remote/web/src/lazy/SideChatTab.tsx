import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Markdown } from '../chat/Markdown';
import { useI18n } from '../i18n';
import { api } from '../store/api';
import type {
  ModelOption,
  PermissionLevel,
  SideChatContextScope,
  SideChatDispatchRequest
} from '../types';
import styles from './lazy.module.css';

interface SideChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  streaming?: boolean;
  error?: string | null;
}

export interface SideChatTabProps {
  sessionId: string;
  permissionLevel: PermissionLevel;
  models?: Array<ModelOption | string>;
  activeModelId?: string;
  sideChatDispatchReq?: SideChatDispatchRequest | null;
  onInsertToComposer?: (text: string) => void;
  onShowToast?: (msg: string) => void;
}

export default function SideChatTab({
  sessionId,
  permissionLevel,
  models = [],
  activeModelId = '',
  sideChatDispatchReq = null,
  onInsertToComposer,
  onShowToast
}: SideChatTabProps) {
  const { t } = useI18n();
  const isReadOnly = permissionLevel === 'L0';
  const bucketKey = sessionId || '__global__';

  const [threadsByBucket, setThreadsByBucket] = useState<Record<string, SideChatMessage[]>>({});
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [contextScope, setContextScope] = useState<SideChatContextScope>('none');
  const [prompt, setPrompt] = useState('');
  const [streamingReqId, setStreamingReqId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [insertedId, setInsertedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeReqRef = useRef<string | null>(null);
  const lastDispatchedIdRef = useRef<number>(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  const messages = threadsByBucket[bucketKey] || [];
  const normalizedModels = useMemo(() => {
    const out: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();
    for (const raw of models) {
      const id = typeof raw === 'string' ? raw.trim() : String(raw?.id || raw?.model || '').trim();
      if (!id || seen.has(id) || id.startsWith('orchestrator:')) continue;
      const label =
        typeof raw === 'string'
          ? id
          : String(raw?.label || raw?.displayName || raw?.shortName || raw?.name || id).trim();
      seen.add(id);
      out.push({ id, label });
    }
    return out;
  }, [models]);

  useEffect(() => {
    setConfirmClear(false);
    setErrorMsg(null);
  }, [bucketKey]);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, streamingReqId]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    []
  );

  const updateBucket = (
    targetBucket: string,
    updater: (prev: SideChatMessage[]) => SideChatMessage[]
  ) => {
    setThreadsByBucket((prev) => ({
      ...prev,
      [targetBucket]: updater(prev[targetBucket] || [])
    }));
  };

  const sendPrompt = (overrideText?: string, overrideSessionId?: string | null) => {
    const trimmed = (overrideText ?? prompt).trim();
    if (!trimmed || streamingReqId || isReadOnly) return;

    const targetSessionId = overrideSessionId ?? (sessionId || null);
    const targetBucket = targetSessionId || '__global__';
    const currentMessages = threadsByBucket[targetBucket] || [];
    const historyPayload = currentMessages
      .filter((m) => !m.error && m.text.trim())
      .map((m) => ({ role: m.role, content: m.text }));

    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now() + 1}`;
    const localReqId = `side-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const controller = new AbortController();
    abortRef.current = controller;
    activeReqRef.current = localReqId;

    setErrorMsg(null);
    if (overrideText === undefined) {
      setPrompt('');
    }
    setStreamingReqId(localReqId);

    updateBucket(targetBucket, (prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: trimmed },
      { id: assistantMsgId, role: 'assistant', text: '', streaming: true }
    ]);

    void api
      .streamSideChatCompletion(
        {
          prompt: trimmed,
          model: selectedModel || activeModelId || undefined,
          contextScope,
          sessionId: targetSessionId,
          history: historyPayload
        },
        {
          signal: controller.signal,
          onMeta: (meta) => {
            if (meta.requestId) {
              activeReqRef.current = meta.requestId;
              setStreamingReqId(meta.requestId);
            }
          },
          onDelta: (evt) => {
            updateBucket(targetBucket, (prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, text: `${m.text}${evt.delta || ''}` } : m
              )
            );
          },
          onDone: (evt) => {
            abortRef.current = null;
            activeReqRef.current = null;
            setStreamingReqId(null);
            updateBucket(targetBucket, (prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, text: evt.text || m.text, streaming: false }
                  : m
              )
            );
          },
          onError: (evt) => {
            abortRef.current = null;
            activeReqRef.current = null;
            setStreamingReqId(null);
            const msg = evt.message || evt.error || 'SIDE_CHAT_FAILED';
            setErrorMsg(msg);
            updateBucket(targetBucket, (prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, streaming: false, error: msg } : m
              )
            );
          }
        }
      )
      .catch((err) => {
        if (controller.signal.aborted) return;
        abortRef.current = null;
        activeReqRef.current = null;
        setStreamingReqId(null);
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        updateBucket(targetBucket, (prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, streaming: false, error: msg } : m
          )
        );
      });
  };

  useEffect(() => {
    if (!sideChatDispatchReq || sideChatDispatchReq.id === lastDispatchedIdRef.current) return;
    const clean = sideChatDispatchReq.text.trim();
    if (!clean) return;
    lastDispatchedIdRef.current = sideChatDispatchReq.id;
    if (isReadOnly || streamingReqId) {
      setPrompt(clean);
      return;
    }
    sendPrompt(clean, sideChatDispatchReq.sessionId);
  }, [sideChatDispatchReq, isReadOnly, streamingReqId]);

  const handleStop = () => {
    const reqId = activeReqRef.current || streamingReqId;
    abortRef.current?.abort();
    abortRef.current = null;
    activeReqRef.current = null;
    setStreamingReqId(null);
    updateBucket(bucketKey, (prev) =>
      prev.map((m) => (m.streaming ? { ...m, streaming: false } : m))
    );
    if (reqId) {
      void api.cancelSideChat(reqId).catch(() => {});
    }
  };

  return (
    <div className={styles.sideChatRoot} data-testid="remote-side-chat-panel">
      <div className={styles.sideChatHead}>
        <span className={styles.sideChatBadge}>{t('sideChat.isolationBadge')}</span>
        {messages.length > 0 && (
          <button
            type="button"
            className="ag-pill-btn"
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              setConfirmClear(false);
              setThreadsByBucket((prev) => ({ ...prev, [bucketKey]: [] }));
            }}
            data-testid="remote-side-chat-clear"
          >
            {confirmClear ? t('sideChat.clearConfirm') : t('sideChat.clear')}
          </button>
        )}
      </div>

      <div className={styles.sideChatControls}>
        <select
          className={styles.sideChatSelect}
          value={selectedModel}
          onChange={(e) => setSelectedModel((e.target as HTMLSelectElement).value)}
          disabled={Boolean(streamingReqId)}
          aria-label={t('sideChat.modelAuto')}
        >
          <option value="">{t('sideChat.modelAuto')}</option>
          {normalizedModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>

        <select
          className={styles.sideChatSelect}
          value={contextScope}
          onChange={(e) =>
            setContextScope((e.target as HTMLSelectElement).value as SideChatContextScope)
          }
          disabled={Boolean(streamingReqId)}
          aria-label={t('sideChat.contextNone')}
        >
          <option value="none">{t('sideChat.contextNone')}</option>
          {sessionId && <option value="session_summary">{t('sideChat.contextSummary')}</option>}
        </select>
      </div>

      {isReadOnly && <div className={styles.sideChatNotice}>{t('sideChat.readOnlyHint')}</div>}
      {errorMsg && <div className={styles.sideChatError}>{errorMsg}</div>}

      <div ref={listRef} className={styles.sideChatList} data-testid="remote-side-chat-messages">
        {messages.length === 0 ? (
          <div className="ag-empty">{t('sideChat.empty')}</div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`${styles.sideChatMsg} ${
                m.role === 'user' ? styles.sideChatMsgUser : styles.sideChatMsgAssistant
              }`}
              data-role={m.role}
            >
              {m.role === 'user' ? (
                <div className={styles.sideChatUserText}>{m.text}</div>
              ) : (
                <Markdown text={m.text} streaming={Boolean(m.streaming)} />
              )}
              {m.error && <div className={styles.sideChatError}>{m.error}</div>}
              {m.role === 'assistant' && !m.streaming && m.text.trim() && (
                <div className={styles.sideChatMsgActions}>
                  <button
                    type="button"
                    className="ag-pill-btn"
                    onClick={() => {
                      navigator.clipboard?.writeText(m.text).catch(() => {});
                      setCopiedId(m.id);
                      onShowToast?.(t('common.copied'));
                      setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1400);
                    }}
                  >
                    {copiedId === m.id ? t('common.copied') : t('common.copy')}
                  </button>
                  {onInsertToComposer && (
                    <button
                      type="button"
                      className="ag-pill-btn"
                      onClick={() => {
                        onInsertToComposer(m.text);
                        setInsertedId(m.id);
                        setTimeout(() => setInsertedId((cur) => (cur === m.id ? null : cur)), 1400);
                      }}
                    >
                      {insertedId === m.id
                        ? t('sideChat.inserted')
                        : t('sideChat.insertToComposer')}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className={styles.sideChatComposer}>
        <textarea
          rows={2}
          className={styles.sideChatTextarea}
          value={prompt}
          disabled={isReadOnly}
          placeholder={t('sideChat.placeholder')}
          data-testid="remote-side-chat-input"
          onInput={(e) => setPrompt((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              sendPrompt();
            }
          }}
        />
        {streamingReqId ? (
          <button
            type="button"
            className="ag-pill-btn"
            onClick={handleStop}
            data-testid="remote-side-chat-stop"
          >
            {t('sideChat.stop')}
          </button>
        ) : (
          <button
            type="button"
            className="ag-pill-btn ag-pill-btn-primary"
            disabled={isReadOnly || !prompt.trim()}
            onClick={() => sendPrompt()}
            data-testid="remote-side-chat-send"
          >
            {t('sideChat.send')}
          </button>
        )}
      </div>
    </div>
  );
}
