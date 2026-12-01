import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type {
  ComposerAttachment,
  ComposerStateResponse,
  ContextDisplayLocation,
  DispatchMode,
  ModelCatalogTree,
  ModelItem,
  TopbarPanelSlot,
} from '../types';
import {
  detectHighRiskPrompt,
  getGhostSuggestions,
  isOptimizerShortcut,
  resolveQuickPrompts,
  truncateGhostLabel,
} from './composerUtils';
import { ComposerContextBar } from './ComposerContextBar';
import { ModelPicker } from './ModelPicker';
import styles from './Composer.module.css';

export interface ComposerProps {
  models: ModelItem[];
  modelTree?: ModelCatalogTree | null;
  selectedModelId?: string | null;
  onSelectModel?: (modelId: string) => void;
  selectedThinkingLevel?: string | null;
  onSelectThinkingLevel?: (level: string | null) => void;
  onSend: (
    text: string,
    modelId?: string,
    thinkingLevel?: string | null,
    attachments?: ComposerAttachment[],
  ) => void | Promise<void>;
  onCancel?: () => void;
  isRunning?: boolean;
  disabled?: boolean;
  sendDisabled?: boolean;
  focusNonce?: number;
  sending?: boolean;
  canceling?: boolean;
  placeholder?: string;
  composerState?: ComposerStateResponse | null;
  contextUsagePct?: number | null;
  onOptimizePrompt?: (text: string) => Promise<string | null>;
  onExportMarkdown?: () => void | Promise<void>;
  exportingMarkdown?: boolean;
  contextPanel?: TopbarPanelSlot | null;
  contextDisplayLocation?: ContextDisplayLocation;
  contextShowSpeed?: boolean;
  onRefreshContext?: () => void;
  onRunCompact?: () => void;
  externalDraftPatch?: { text: string; nonce: number } | null;
  sessionKey?: string | null;
  lastSentMessage?: string | null;
  dispatchMode?: DispatchMode;
  onDispatchModeChange?: (mode: DispatchMode) => void;
}

const MAX_SENT_MESSAGE_HISTORY = 20;
const MAX_ATTACHMENTS = 8;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;
const NEW_SESSION_DRAFT_KEY = '__new__';
const COMPOSER_DRAFTS_STORAGE_KEY = 'agy.web.composerDrafts.v1';
const MAX_PERSISTED_DRAFTS = 50;

interface SessionDraftEntry {
  text: string;
  attachments: ComposerAttachment[];
  preOptimizeText: string | null;
  optimizedResultText: string | null;
}

function resolveDraftBucketKey(sessionKey: string | null | undefined): string {
  const clean = typeof sessionKey === 'string' ? sessionKey.trim() : '';
  return clean || NEW_SESSION_DRAFT_KEY;
}

function readStoredTextDrafts(): Record<string, string> {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return {};
    const raw = window.sessionStorage.getItem(COMPOSER_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredTextDraft(bucketKey: string, text: string): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const all = readStoredTextDrafts();
    if (text.length > 0) {
      delete all[bucketKey];
      all[bucketKey] = text;
      const keys = Object.keys(all);
      if (keys.length > MAX_PERSISTED_DRAFTS) {
        for (const k of keys.slice(0, keys.length - MAX_PERSISTED_DRAFTS)) {
          delete all[k];
        }
      }
    } else {
      delete all[bucketKey];
    }
    if (Object.keys(all).length === 0) {
      window.sessionStorage.removeItem(COMPOSER_DRAFTS_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(COMPOSER_DRAFTS_STORAGE_KEY, JSON.stringify(all));
    }
  } catch {
    // Ignore storage failures in restricted contexts
  }
}
const TEXT_FILE_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs',
  'py', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs',
  'css', 'scss', 'less', 'html', 'htm', 'xml', 'svg', 'yaml', 'yml', 'toml',
  'ini', 'cfg', 'conf', 'env', 'sh', 'bash', 'zsh', 'sql', 'csv', 'tsv', 'log',
  'dockerfile', 'makefile', 'gitignore',
]);

function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isSupportedTextFile(file: File): boolean {
  if (file.type && (file.type.startsWith('text/') || file.type === 'application/json' || file.type === 'application/xml' || file.type === 'application/javascript' || file.type === 'application/typescript')) {
    return true;
  }
  const name = file.name || '';
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : name.toLowerCase();
  return TEXT_FILE_EXTENSIONS.has(ext);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

function normalizeSentMessageText(rawText?: string | null): string {
  const cleaned = String(rawText ?? '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n+$/, '');
  return cleaned.trim().length > 0 ? cleaned : '';
}

function QuickPromptIcon({ id, template }: { id: string; template: string }) {
  const key = id.trim().toLowerCase();
  const common = {
    width: 12,
    height: 12,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  if (key === 'compact') {
    return (
      <svg {...common}>
        <path d="M4 14h6v6" />
        <path d="M20 10h-6V4" />
        <path d="m14 10 7-7" />
        <path d="m3 21 7-7" />
      </svg>
    );
  }
  if (key === 'plan') {
    return (
      <svg {...common}>
        <path d="M9 6h11" />
        <path d="M9 12h11" />
        <path d="M9 18h11" />
        <path d="M4 6h.01" />
        <path d="M4 12h.01" />
        <path d="M4 18h.01" />
      </svg>
    );
  }
  if (key === 'grill-me') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9a2.5 2.5 0 0 1 5 .5c0 1.8-2.5 2.2-2.5 3.8" />
        <path d="M12 17h.01" />
      </svg>
    );
  }
  if (key === 'btw') {
    return (
      <svg {...common}>
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    );
  }
  if (key === 'learn') {
    return (
      <svg {...common}>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    );
  }
  if (key === 'goal') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="12" cy="12" r="1" />
      </svg>
    );
  }
  if (key === 'boost') {
    return (
      <svg {...common}>
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    );
  }
  if (key === 'swarm') {
    return (
      <svg {...common}>
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="6" r="2.5" />
        <circle cx="12" cy="18" r="2.5" />
        <path d="M8.2 7.5 15.8 7.5" />
        <path d="M7.3 8.2 10.7 15.8" />
        <path d="M16.7 8.2 13.3 15.8" />
      </svg>
    );
  }
  if (key === 'teamwork') {
    return (
      <svg {...common}>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="3" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a3 3 0 0 1 0 5.74" />
      </svg>
    );
  }
  if (key === 'browser') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M3.6 9h16.8" />
        <path d="M3.6 15h16.8" />
        <path d="M12 3a14 14 0 0 1 0 18" />
        <path d="M12 3a14 14 0 0 0 0 18" />
      </svg>
    );
  }
  if (key === 'schedule') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  }
  if (key === 'reload') {
    return (
      <svg {...common}>
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
    );
  }
  if (template.trim().startsWith('/')) {
    return (
      <svg {...common}>
        <polyline points="4 17 10 11 4 5" />
        <line x1="12" y1="19" x2="20" y2="19" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <polyline points="9 10 4 15 9 20" />
      <path d="M20 4v7a4 4 0 0 1-4 4H4" />
    </svg>
  );
}

function SparkleIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path d="M20 3v4" />
      <path d="M22 5h-4" />
    </svg>
  );
}

function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.8" />
      <path
        d="M8 2.5A5.5 5.5 0 0 1 13.5 8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
    </svg>
  );
}

function SendArrowIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

function PaperclipIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

export function Composer({
  models,
  modelTree,
  selectedModelId,
  onSelectModel,
  selectedThinkingLevel,
  onSelectThinkingLevel,
  onSend,
  onCancel,
  isRunning = false,
  disabled = false,
  sendDisabled = false,
  focusNonce = 0,
  sending = false,
  canceling = false,
  placeholder,
  composerState,
  contextUsagePct = null,
  onOptimizePrompt,
  contextPanel = null,
  contextDisplayLocation = 'topbar',
  contextShowSpeed = false,
  onRefreshContext,
  onRunCompact,
  externalDraftPatch = null,
  sessionKey,
  lastSentMessage = null,
  dispatchMode = 'steer',
  onDispatchModeChange,
}: ComposerProps) {
  const { locale, t } = useI18n();
  const shouldPersistDrafts = sessionKey !== undefined;
  const initialBucketKey = resolveDraftBucketKey(sessionKey);
  const draftsBySessionRef = useRef<Map<string, SessionDraftEntry> | null>(null);
  if (draftsBySessionRef.current === null) {
    const initialMap = new Map<string, SessionDraftEntry>();
    if (shouldPersistDrafts) {
      const persisted = readStoredTextDrafts();
      for (const [k, v] of Object.entries(persisted)) {
        initialMap.set(k, {
          text: v,
          attachments: [],
          preOptimizeText: null,
          optimizedResultText: null,
        });
      }
    }
    draftsBySessionRef.current = initialMap;
  }
  const initialDraft = draftsBySessionRef.current.get(initialBucketKey);

  const [text, setText] = useState<string>(() => initialDraft?.text ?? '');
  const [attachments, setAttachments] = useState<ComposerAttachment[]>(
    () => initialDraft?.attachments ?? [],
  );
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [preOptimizeText, setPreOptimizeText] = useState<string | null>(
    () => initialDraft?.preOptimizeText ?? null,
  );
  const [optimizedResultText, setOptimizedResultText] = useState<string | null>(
    () => initialDraft?.optimizedResultText ?? null,
  );
  const [ghostIndex, setGhostIndex] = useState(0);
  const [ghostDismissed, setGhostDismissed] = useState(false);
  const [quickPillsOverflowRight, setQuickPillsOverflowRight] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentsRef = useRef<ComposerAttachment[]>(attachments);
  attachmentsRef.current = attachments;
  const quickPillsRef = useRef<HTMLDivElement | null>(null);
  const lastDraftPatchNonceRef = useRef<number | null>(null);
  const isImeComposingRef = useRef(false);
  const pendingCaretEndRef = useRef<number | null>(null);
  const sentMessageHistoryBySessionRef = useRef<Map<string, string[]>>(new Map());
  const lastSyncedPropMessageRef = useRef<{ sessionKey: string; text: string }>({
    sessionKey: '',
    text: '',
  });
  const textRef = useRef<string>(text);
  textRef.current = text;
  const preOptimizeTextRef = useRef<string | null>(preOptimizeText);
  preOptimizeTextRef.current = preOptimizeText;
  const optimizedResultTextRef = useRef<string | null>(optimizedResultText);
  optimizedResultTextRef.current = optimizedResultText;
  const sessionKeyRef = useRef<string | null>(sessionKey ?? null);
  sessionKeyRef.current = sessionKey ?? null;
  const activeDraftKeyRef = useRef<string>(initialBucketKey);

  const persistSessionDraft = (
    bucketKey: string,
    draft: SessionDraftEntry,
  ) => {
    const map = draftsBySessionRef.current!;
    if (draft.text.length === 0 && draft.attachments.length === 0) {
      map.delete(bucketKey);
    } else {
      map.set(bucketKey, draft);
    }
    if (shouldPersistDrafts) {
      writeStoredTextDraft(bucketKey, draft.text);
    }
  };

  // Preserve and restore per-session drafts whenever switching sessions
  useLayoutEffect(() => {
    const nextBucketKey = resolveDraftBucketKey(sessionKey);
    const prevBucketKey = activeDraftKeyRef.current;
    if (prevBucketKey === nextBucketKey) return;

    persistSessionDraft(prevBucketKey, {
      text: textRef.current,
      attachments: attachmentsRef.current,
      preOptimizeText: preOptimizeTextRef.current,
      optimizedResultText: optimizedResultTextRef.current,
    });

    activeDraftKeyRef.current = nextBucketKey;
    const restored = draftsBySessionRef.current!.get(nextBucketKey);
    const nextText = restored?.text ?? '';
    const nextAttachments = restored?.attachments ?? [];
    const nextPreOpt = restored?.preOptimizeText ?? null;
    const nextOptRes = restored?.optimizedResultText ?? null;

    textRef.current = nextText;
    attachmentsRef.current = nextAttachments;
    preOptimizeTextRef.current = nextPreOpt;
    optimizedResultTextRef.current = nextOptRes;

    setText(nextText);
    setAttachments(nextAttachments);
    setPreOptimizeText(nextPreOpt);
    setOptimizedResultText(nextOptRes);
    setAttachError(null);
  }, [sessionKey]);

  const defaultModelId = useMemo(() => {
    const flaggedDefault = models.find((m) => m.isDefault && !m.disabled);
    if (flaggedDefault) return flaggedDefault.id;
    const firstEnabled = models.find((m) => !m.disabled);
    return firstEnabled?.id || models[0]?.id || '';
  }, [models]);

  const [internalModelId, setInternalModelId] = useState<string>(defaultModelId);
  const [internalThinkingLevel, setInternalThinkingLevel] = useState<string | null>(null);

  useEffect(() => {
    if (selectedModelId !== undefined) return;
    if (!internalModelId && defaultModelId) {
      setInternalModelId(defaultModelId);
    }
  }, [selectedModelId, internalModelId, defaultModelId]);

  const activeModelId =
    selectedModelId !== undefined && selectedModelId !== null
      ? selectedModelId
      : internalModelId || defaultModelId;

  const activeThinkingLevel =
    selectedThinkingLevel !== undefined ? selectedThinkingLevel : internalThinkingLevel;

  const settings = composerState?.settings || {};
  const showQuickBar =
    settings.quickPromptsEnabled !== false &&
    settings.quickPromptBarVisible !== false &&
    settings.showQuickBar !== false;

  const quickPrompts = useMemo(
    () => resolveQuickPrompts(composerState, locale),
    [composerState, locale],
  );

  const autoCompactThreshold =
    typeof settings.autoCompactThreshold === 'number' ? settings.autoCompactThreshold : 80;
  const compactRecommended =
    settings.autoCompactEnabled !== false &&
    typeof contextUsagePct === 'number' &&
    contextUsagePct >= autoCompactThreshold;

  const highRiskEnabled = settings.highRiskGuardEnabled !== false;
  const riskCheck = useMemo(
    () => (highRiskEnabled ? detectHighRiskPrompt(text) : { risky: false, labels: [] }),
    [highRiskEnabled, text],
  );

  const showOptimize =
    Boolean(onOptimizePrompt) &&
    settings.promptOptimizerEnabled !== false &&
    settings.showPromptOptimizer !== false;

  const ghostEnabled = settings.ghostSuggest !== false;
  const arrowUpRecallEnabled = settings.arrowUpRecallLastSent !== false;
  const ghostSuggestions = useMemo(
    () =>
      ghostEnabled
        ? getGhostSuggestions({
            text,
            composerState,
            quickPrompts,
            contextUsagePct,
            autoCompactThreshold,
          })
        : [],
    [ghostEnabled, text, composerState, quickPrompts, contextUsagePct, autoCompactThreshold],
  );

  const ghostSig = ghostSuggestions.join('|');
  useEffect(() => {
    setGhostIndex(0);
    setGhostDismissed(false);
  }, [ghostSig]);

  const activeGhostSuggestion =
    ghostEnabled && !ghostDismissed && ghostSuggestions.length > 0
      ? ghostSuggestions[ghostIndex % ghostSuggestions.length]
      : null;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
    }
    if (pendingCaretEndRef.current !== null) {
      const pos = Math.min(pendingCaretEndRef.current, el.value.length);
      pendingCaretEndRef.current = null;
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  }, [text]);

  const recordSentMessageForSession = (sessionId: string | null, rawText: string) => {
    const normalized = normalizeSentMessageText(rawText);
    if (!normalized) return;
    const bucketKey = sessionId || '__default__';
    const history = sentMessageHistoryBySessionRef.current.get(bucketKey) || [];
    if (history[history.length - 1] !== normalized) {
      history.push(normalized);
      if (history.length > MAX_SENT_MESSAGE_HISTORY) {
        history.splice(0, history.length - MAX_SENT_MESSAGE_HISTORY);
      }
      sentMessageHistoryBySessionRef.current.set(bucketKey, history);
    }
  };

  useEffect(() => {
    const bucketKey = sessionKey || '__default__';
    const normalizedProp = normalizeSentMessageText(lastSentMessage);
    if (!normalizedProp) return;
    if (
      lastSyncedPropMessageRef.current.sessionKey === bucketKey &&
      lastSyncedPropMessageRef.current.text === normalizedProp
    ) {
      return;
    }
    lastSyncedPropMessageRef.current = { sessionKey: bucketKey, text: normalizedProp };
    recordSentMessageForSession(sessionKey ?? null, normalizedProp);
  }, [sessionKey, lastSentMessage]);

  const getLastSentMessage = (): string => {
    const bucketKey = sessionKeyRef.current || '__default__';
    const history = sentMessageHistoryBySessionRef.current.get(bucketKey);
    if (history && history.length > 0) {
      return history[history.length - 1];
    }
    return normalizeSentMessageText(lastSentMessage);
  };

  const trimmed = text.trim();
  const canSend = (trimmed.length > 0 || attachments.length > 0) && !disabled && !sendDisabled && !sending;

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    setAttachError(null);
    const currentCount = attachmentsRef.current.length;
    const remainingSlots = MAX_ATTACHMENTS - currentCount;
    if (remainingSlots <= 0) {
      setAttachError(t('composer.attachTooMany', { max: MAX_ATTACHMENTS }));
      return;
    }
    const nextItems: ComposerAttachment[] = [];
    let firstError: string | null = null;
    for (const file of files) {
      if (nextItems.length >= remainingSlots) {
        firstError = firstError || t('composer.attachTooMany', { max: MAX_ATTACHMENTS });
        break;
      }
      const isImg = Boolean(file.type && file.type.startsWith('image/'));
      if (isImg) {
        if (file.size > MAX_IMAGE_BYTES) {
          firstError = firstError || t('composer.attachImageTooLarge', { name: file.name || 'image' });
          continue;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          nextItems.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            kind: 'image',
            name: file.name || 'pasted-image.png',
            mimeType: file.type || 'image/png',
            size: file.size,
            dataUrl,
          });
        } catch {
          firstError = firstError || t('composer.attachUnsupported', { name: file.name || 'image' });
        }
        continue;
      }
      if (isSupportedTextFile(file)) {
        if (file.size > MAX_TEXT_FILE_BYTES) {
          firstError = firstError || t('composer.attachFileTooLarge', { name: file.name || 'file' });
          continue;
        }
        try {
          const textContent = await readFileAsText(file);
          nextItems.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            kind: 'file',
            name: file.name || 'attachment.txt',
            mimeType: file.type || 'text/plain',
            size: file.size,
            textContent,
          });
        } catch {
          firstError = firstError || t('composer.attachUnsupported', { name: file.name || 'file' });
        }
        continue;
      }
      firstError = firstError || t('composer.attachUnsupported', { name: file.name || 'file' });
    }
    if (firstError) {
      setAttachError(firstError);
    }
    if (nextItems.length > 0) {
      setAttachments((prev) => {
        const merged = [...prev, ...nextItems].slice(0, MAX_ATTACHMENTS);
        attachmentsRef.current = merged;
        persistSessionDraft(activeDraftKeyRef.current, {
          text: textRef.current,
          attachments: merged,
          preOptimizeText: preOptimizeTextRef.current,
          optimizedResultText: optimizedResultTextRef.current,
        });
        return merged;
      });
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachError(null);
    setAttachments((prev) => {
      const next = prev.filter((item) => item.id !== id);
      attachmentsRef.current = next;
      persistSessionDraft(activeDraftKeyRef.current, {
        text: textRef.current,
        attachments: next,
        preOptimizeText: preOptimizeTextRef.current,
        optimizedResultText: optimizedResultTextRef.current,
      });
      return next;
    });
  };

  const handlePaste = (ev: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = ev.clipboardData?.items;
    if (!items || items.length === 0) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && item.kind === 'file') {
        const f = item.getAsFile();
        if (f && f.type.startsWith('image/')) {
          files.push(f);
        }
      }
    }
    if (files.length > 0) {
      ev.preventDefault();
      void processFiles(files);
    }
  };

  const handleTextChange = (nextVal: string) => {
    textRef.current = nextVal;
    setText(nextVal);
    let nextPre = preOptimizeTextRef.current;
    let nextOpt = optimizedResultTextRef.current;
    if (nextPre !== null && nextVal !== nextOpt) {
      nextPre = null;
      nextOpt = null;
      preOptimizeTextRef.current = null;
      optimizedResultTextRef.current = null;
      setPreOptimizeText(null);
      setOptimizedResultText(null);
    }
    persistSessionDraft(activeDraftKeyRef.current, {
      text: nextVal,
      attachments: attachmentsRef.current,
      preOptimizeText: nextPre,
      optimizedResultText: nextOpt,
    });
  };

  useEffect(() => {
    if (!externalDraftPatch) return;
    if (lastDraftPatchNonceRef.current === externalDraftPatch.nonce) return;
    lastDraftPatchNonceRef.current = externalDraftPatch.nonce;
    handleTextChange(externalDraftPatch.text);
    textareaRef.current?.focus();
  }, [externalDraftPatch]);

  useEffect(() => {
    if (!focusNonce || focusNonce <= 0 || disabled) return;
    const focusTextarea = () => {
      textareaRef.current?.focus();
    };
    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(focusTextarea);
      return () => cancelAnimationFrame(rafId);
    }
    focusTextarea();
    return undefined;
  }, [focusNonce, disabled]);

  useLayoutEffect(() => {
    const el = quickPillsRef.current;
    if (!el) {
      setQuickPillsOverflowRight(false);
      return;
    }
    const updateOverflow = () => {
      setQuickPillsOverflowRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    };
    updateOverflow();
    el.addEventListener('scroll', updateOverflow, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(updateOverflow) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', updateOverflow);
      ro?.disconnect();
    };
  }, [showQuickBar, quickPrompts.length, compactRecommended]);

  const submitMessage = async () => {
    if (!canSend) return;
    const payload = trimmed;
    const draftBeforeSend = text;
    const attachmentsBeforeSend = attachmentsRef.current;
    const sessionKeyBeforeSend = sessionKeyRef.current;
    const draftKeyBeforeSend = resolveDraftBucketKey(sessionKeyBeforeSend);
    const prevPreOptimize = preOptimizeText;
    const prevOptimizedResult = optimizedResultText;
    const modelToUse = activeModelId || undefined;

    textRef.current = '';
    attachmentsRef.current = [];
    preOptimizeTextRef.current = null;
    optimizedResultTextRef.current = null;
    persistSessionDraft(draftKeyBeforeSend, {
      text: '',
      attachments: [],
      preOptimizeText: null,
      optimizedResultText: null,
    });
    setText('');
    setAttachments([]);
    setAttachError(null);
    setPreOptimizeText(null);
    setOptimizedResultText(null);

    try {
      const hasAtt = attachmentsBeforeSend.length > 0;
      const result = hasAtt
        ? onSend(payload, modelToUse, activeThinkingLevel ?? null, attachmentsBeforeSend)
        : activeThinkingLevel
          ? onSend(payload, modelToUse, activeThinkingLevel)
          : onSend(payload, modelToUse);
      if (result && typeof (result as Promise<void>).then === 'function') {
        await result;
      }
      recordSentMessageForSession(sessionKeyBeforeSend, draftBeforeSend);
    } catch {
      // Restore draft only if the user hasn't started typing a new message in that session.
      const restoredEntry: SessionDraftEntry = {
        text: draftBeforeSend,
        attachments: attachmentsBeforeSend,
        preOptimizeText: prevPreOptimize,
        optimizedResultText: prevOptimizedResult,
      };
      if (textRef.current === '' && sessionKeyRef.current === sessionKeyBeforeSend) {
        textRef.current = draftBeforeSend;
        setText(draftBeforeSend);
        if (attachmentsBeforeSend.length > 0 && attachmentsRef.current.length === 0) {
          attachmentsRef.current = attachmentsBeforeSend;
          setAttachments(attachmentsBeforeSend);
        }
        preOptimizeTextRef.current = prevPreOptimize;
        optimizedResultTextRef.current = prevOptimizedResult;
        setPreOptimizeText(prevPreOptimize);
        setOptimizedResultText(prevOptimizedResult);
        persistSessionDraft(draftKeyBeforeSend, restoredEntry);
      } else if (sessionKeyRef.current !== sessionKeyBeforeSend) {
        const existingSaved = draftsBySessionRef.current!.get(draftKeyBeforeSend);
        if (!existingSaved || (existingSaved.text === '' && existingSaved.attachments.length === 0)) {
          persistSessionDraft(draftKeyBeforeSend, restoredEntry);
        }
      }
    }
  };

  const acceptGhostSuggestion = () => {
    if (!activeGhostSuggestion) return false;
    const nextVal = activeGhostSuggestion.startsWith('/')
      ? `${activeGhostSuggestion} `
      : activeGhostSuggestion;
    handleTextChange(nextVal);
    setGhostDismissed(true);
    textareaRef.current?.focus();
    return true;
  };

  const cycleGhostSuggestion = () => {
    if (ghostSuggestions.length <= 1) return;
    setGhostDismissed(false);
    setGhostIndex((prev) => (prev + 1) % ghostSuggestions.length);
  };

  const handleOptimizeClick = async () => {
    if (!onOptimizePrompt || !trimmed || optimizing || disabled) return;
    const draftBefore = text;
    const draftKeyAtStart = activeDraftKeyRef.current;
    setOptimizing(true);
    try {
      const next = await onOptimizePrompt(draftBefore);
      if (typeof next === 'string' && next.trim()) {
        if (activeDraftKeyRef.current === draftKeyAtStart) {
          preOptimizeTextRef.current = draftBefore;
          optimizedResultTextRef.current = next;
          textRef.current = next;
          setPreOptimizeText(draftBefore);
          setOptimizedResultText(next);
          setText(next);
          persistSessionDraft(draftKeyAtStart, {
            text: next,
            attachments: attachmentsRef.current,
            preOptimizeText: draftBefore,
            optimizedResultText: next,
          });
          textareaRef.current?.focus();
        } else {
          const saved = draftsBySessionRef.current!.get(draftKeyAtStart);
          persistSessionDraft(draftKeyAtStart, {
            text: next,
            attachments: saved?.attachments ?? [],
            preOptimizeText: draftBefore,
            optimizedResultText: next,
          });
        }
      }
    } finally {
      setOptimizing(false);
    }
  };

  const handleUndoOptimize = () => {
    if (preOptimizeText === null || optimizing || disabled) return;
    const restored = preOptimizeText;
    preOptimizeTextRef.current = null;
    optimizedResultTextRef.current = null;
    textRef.current = restored;
    setPreOptimizeText(null);
    setOptimizedResultText(null);
    setText(restored);
    persistSessionDraft(activeDraftKeyRef.current, {
      text: restored,
      attachments: attachmentsRef.current,
      preOptimizeText: null,
      optimizedResultText: null,
    });
    textareaRef.current?.focus();
  };

  const isImeComposingEvent = (ev: React.KeyboardEvent<HTMLTextAreaElement>): boolean =>
    Boolean(
      isImeComposingRef.current ||
        ev.nativeEvent.isComposing ||
        ev.keyCode === 229 ||
        ev.which === 229 ||
        ev.key === 'Process',
    );

  const handleKeyDown = (ev: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showOptimize && isOptimizerShortcut(ev, settings.optimizerShortcut)) {
      ev.preventDefault();
      if (preOptimizeText !== null && text === optimizedResultText) {
        handleUndoOptimize();
      } else {
        void handleOptimizeClick();
      }
      return;
    }

    if (isImeComposingEvent(ev)) {
      return;
    }

    if (
      (ev.key === 'Tab' || (ev.key === 'ArrowRight' && text.length === 0)) &&
      !ev.shiftKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      activeGhostSuggestion
    ) {
      ev.preventDefault();
      acceptGhostSuggestion();
      return;
    }

    if (ev.key === 'Escape' && activeGhostSuggestion) {
      ev.preventDefault();
      setGhostDismissed(true);
      return;
    }

    if (
      text.length === 0 &&
      !ev.shiftKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey
    ) {
      if (ev.key === 'ArrowUp' && arrowUpRecallEnabled) {
        if (ev.defaultPrevented) return;
        const lastMsg = getLastSentMessage();
        if (!lastMsg) return;
        ev.preventDefault();
        ev.stopPropagation();
        setPreOptimizeText(null);
        setOptimizedResultText(null);
        pendingCaretEndRef.current = lastMsg.length;
        handleTextChange(lastMsg);
        return;
      }

      if (
        (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') &&
        ghostEnabled &&
        !ghostDismissed &&
        ghostSuggestions.length > 1
      ) {
        ev.preventDefault();
        ev.stopPropagation();
        setGhostIndex((prev) =>
          ev.key === 'ArrowDown'
            ? (prev + 1) % ghostSuggestions.length
            : (prev - 1 + ghostSuggestions.length) % ghostSuggestions.length,
        );
        return;
      }
    }

    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      void submitMessage();
    }
  };

  const handleSubmit = (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    void submitMessage();
  };

  const handleModelChange = (nextId: string) => {
    if (selectedModelId === undefined) {
      setInternalModelId(nextId);
    }
    onSelectModel?.(nextId);
  };

  const handleThinkingLevelChange = (nextLevel: string | null) => {
    if (selectedThinkingLevel === undefined) {
      setInternalThinkingLevel(nextLevel);
    }
    onSelectThinkingLevel?.(nextLevel);
  };

  const handleInsertQuickPrompt = (template: string) => {
    const cleanTpl = template.trim();
    const prevTrimmed = text.trimStart();
    const nextVal = !prevTrimmed
      ? `${cleanTpl} `
      : prevTrimmed.startsWith(cleanTpl)
        ? text
        : `${cleanTpl} ${prevTrimmed}`;
    handleTextChange(nextVal);
    textareaRef.current?.focus();
  };

  const handlePlusClick = () => {
    if (disabled) return;
    if (!text.trim()) {
      handleTextChange('/');
    }
    textareaRef.current?.focus();
  };

  const canUndoOptimize = preOptimizeText !== null && !optimizing;

  return (
    <form className={styles.composer} onSubmit={handleSubmit} data-testid="composer-form">
      {activeGhostSuggestion && (
        <div
          className={styles.ghostRow}
          role="region"
          aria-label={t('composer.perceptionHint')}
          data-testid="composer-ghost-bar"
        >
          <button
            type="button"
            className={styles.ghostAcceptBtn}
            onClick={acceptGhostSuggestion}
            title={activeGhostSuggestion}
            data-full-suggestion={activeGhostSuggestion}
            data-testid="composer-ghost-accept"
          >
            <span className={styles.ghostIcon}>
              <SparkleIcon size={12} />
            </span>
            <span className={styles.ghostPrefix}>{t('composer.perceptionHint')}</span>
            <span className={styles.ghostText} data-testid="composer-ghost-text">
              {truncateGhostLabel(activeGhostSuggestion, 48)}
            </span>
            <kbd className={styles.ghostKbd}>{t('composer.ghostAcceptHint')}</kbd>
          </button>
          {ghostSuggestions.length > 1 && (
            <button
              type="button"
              className={styles.ghostCycleBtn}
              onClick={cycleGhostSuggestion}
              aria-label={t('composer.ghostCycle')}
              title={t('composer.ghostCycle')}
              data-testid="composer-ghost-cycle"
            >
              ↓ {(ghostIndex % ghostSuggestions.length) + 1}/{ghostSuggestions.length}
            </button>
          )}
        </div>
      )}

      {showQuickBar && (
        <div
          className={styles.topBar}
          role="toolbar"
          aria-label={t('composer.quickBarLabel')}
          data-testid="composer-quick-bar"
        >
          <div
            ref={quickPillsRef}
            className={styles.quickPills}
            data-overflow-right={quickPillsOverflowRight ? 'true' : 'false'}
          >
            {quickPrompts.map((item) => {
              const isCompactHighlight =
                compactRecommended && (item.id === 'compact' || item.label.includes('/compact'));
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`${styles.quickPill} ${isCompactHighlight ? styles.quickPillAlert : ''}`}
                  onClick={() => handleInsertQuickPrompt(item.template)}
                  disabled={disabled}
                  title={item.template.trim()}
                  data-testid={`quick-prompt-${item.id}`}
                >
                  <span className={styles.quickPillIcon} aria-hidden="true">
                    <QuickPromptIcon id={item.id} template={item.template} />
                  </span>
                  <span className={styles.quickPillLabel}>{item.label}</span>
                </button>
              );
            })}
            {compactRecommended && (
              <span className={styles.compactNotice} data-testid="composer-compact-recommended">
                {t('composer.compactRecommended')}
              </span>
            )}
          </div>
        </div>
      )}

      {riskCheck.risky && (
        <div
          className={styles.highRiskBanner}
          role="alert"
          data-testid="composer-high-risk-banner"
        >
          <span aria-hidden="true">⚠</span>
          <span>{t('composer.highRiskWarning', { labels: riskCheck.labels.join(', ') })}</span>
        </div>
      )}

      <div
        className={`${styles.inner} ${dragOver ? styles.innerDragOver : ''}`}
        onDragOver={(ev) => {
          if (disabled) return;
          if (ev.dataTransfer?.types?.includes('Files')) {
            ev.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={(ev) => {
          if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
          setDragOver(false);
        }}
        onDrop={(ev) => {
          setDragOver(false);
          if (disabled) return;
          if (ev.dataTransfer?.files && ev.dataTransfer.files.length > 0) {
            ev.preventDefault();
            void processFiles(ev.dataTransfer.files);
          }
        }}
        onClick={(ev) => {
          if (!disabled && ev.target === ev.currentTarget) {
            textareaRef.current?.focus();
          }
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className={styles.hiddenFileInput}
          accept="image/*,.txt,.md,.markdown,.json,.js,.jsx,.ts,.tsx,.py,.go,.rs,.css,.scss,.html,.xml,.yaml,.yml,.toml,.csv,.log,.sh,.sql"
          onChange={(ev) => {
            if (ev.target.files && ev.target.files.length > 0) {
              void processFiles(ev.target.files);
            }
            ev.target.value = '';
          }}
          data-testid="composer-file-input"
        />

        {attachments.length > 0 && (
          <div className={styles.attachmentStrip} data-testid="composer-attachments">
            {attachments.map((att) => (
              <div
                key={att.id}
                className={styles.attachmentChip}
                data-testid={`composer-attachment-${att.kind}`}
              >
                {att.kind === 'image' && att.dataUrl ? (
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className={styles.attachmentThumb}
                  />
                ) : (
                  <span className={styles.attachmentFileIcon} aria-hidden="true">
                    📄
                  </span>
                )}
                <div className={styles.attachmentMeta}>
                  <span className={styles.attachmentName} title={att.name}>
                    {att.name}
                  </span>
                  <span className={styles.attachmentSize}>
                    {formatAttachmentBytes(att.size)}
                  </span>
                </div>
                <button
                  type="button"
                  className={styles.attachmentRemoveBtn}
                  onClick={() => handleRemoveAttachment(att.id)}
                  aria-label={t('composer.attachRemove', { name: att.name })}
                  title={t('composer.attachRemove', { name: att.name })}
                  data-testid="composer-attachment-remove"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        {attachError && (
          <div className={styles.attachError} role="alert" data-testid="composer-attach-error">
            {attachError}
          </div>
        )}

        {dragOver && (
          <div className={styles.dropOverlay} aria-hidden="true">
            {t('composer.attachDropHint')}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className={styles.textarea}
          value={text}
          onChange={(ev) => handleTextChange(ev.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCompositionStart={() => {
            isImeComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isImeComposingRef.current = false;
          }}
          placeholder={placeholder ?? t('composer.placeholder')}
          disabled={disabled}
          rows={2}
          aria-label={t('composer.placeholder')}
          data-testid="composer-textarea"
        />

        {showOptimize && (
          <div className={styles.optRow}>
            {canUndoOptimize && (
              <button
                type="button"
                className={`${styles.optCircleBtn} ${styles.undoBtn}`}
                onClick={handleUndoOptimize}
                disabled={disabled}
                title={t('composer.undoOptimize')}
                aria-label={t('composer.undoOptimize')}
                data-testid="composer-undo-optimize-btn"
              >
                <UndoIcon />
              </button>
            )}
            <button
              type="button"
              className={styles.optCircleBtn}
              onClick={() => void handleOptimizeClick()}
              disabled={!trimmed || optimizing || disabled}
              aria-busy={optimizing}
              aria-label={optimizing ? t('composer.optimizing') : t('composer.optimize')}
              title={
                settings.optimizerShortcut
                  ? `${t('composer.optimize')} (${settings.optimizerShortcut})`
                  : `${t('composer.optimize')} (Cmd/Ctrl+Shift+O)`
              }
              data-testid="composer-optimize-btn"
            >
              {optimizing ? (
                <SpinnerIcon className={styles.spinIcon} />
              ) : (
                <SparkleIcon size={14} />
              )}
            </button>
          </div>
        )}

        <div className={styles.toolbar}>
          <div className={styles.leftControls}>
            <button
              type="button"
              className={styles.plusBtn}
              onClick={handlePlusClick}
              disabled={disabled}
              title={t('composer.quickInsert')}
              aria-label={t('composer.quickInsert')}
              data-testid="composer-plus-btn"
            >
              <PlusIcon />
            </button>
            <button
              type="button"
              className={styles.plusBtn}
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled || attachments.length >= MAX_ATTACHMENTS}
              title={t('composer.attachFile')}
              aria-label={t('composer.attachFile')}
              data-testid="composer-attach-btn"
            >
              <PaperclipIcon />
            </button>
            <ModelPicker
              models={models}
              tree={modelTree}
              selectedModelId={activeModelId}
              onSelectModel={handleModelChange}
              selectedThinkingLevel={activeThinkingLevel}
              onSelectThinkingLevel={handleThinkingLevelChange}
              disabled={disabled}
            />
          </div>

          <div className={styles.actions}>
            {onDispatchModeChange && (
              <div
                className={styles.dispatchSwitch}
                role="group"
                aria-label={t('composer.dispatchModeLabel')}
                data-testid="composer-dispatch-mode"
              >
                <button
                  type="button"
                  className={`${styles.dispatchBtn} ${
                    dispatchMode === 'queue' ? styles.dispatchBtnActive : ''
                  }`}
                  onClick={() => onDispatchModeChange('queue')}
                  disabled={disabled}
                  aria-pressed={dispatchMode === 'queue'}
                  title={t('composer.dispatchQueueHint')}
                  data-testid="composer-dispatch-queue"
                >
                  {t('composer.dispatchQueue')}
                </button>
                <button
                  type="button"
                  className={`${styles.dispatchBtn} ${
                    dispatchMode === 'steer' ? styles.dispatchBtnActive : ''
                  }`}
                  onClick={() => onDispatchModeChange('steer')}
                  disabled={disabled}
                  aria-pressed={dispatchMode === 'steer'}
                  title={t('composer.dispatchSteerHint')}
                  data-testid="composer-dispatch-steer"
                >
                  {t('composer.dispatchSteer')}
                </button>
              </div>
            )}
            {isRunning && (
              <button
                type="button"
                className={styles.stopBtn}
                onClick={onCancel}
                disabled={canceling || !onCancel}
                data-testid="composer-cancel-btn"
              >
                {canceling ? t('composer.stopping') : t('composer.stop')}
              </button>
            )}
            <button
              type="submit"
              className={styles.sendBtn}
              disabled={!canSend}
              aria-label={
                sending
                  ? t('composer.sending')
                  : isRunning && dispatchMode === 'queue'
                    ? t('composer.enqueue')
                    : t('composer.send')
              }
              title={
                sending
                  ? t('composer.sending')
                  : isRunning && dispatchMode === 'queue'
                    ? t('composer.enqueue')
                    : t('composer.send')
              }
              data-testid="composer-send-btn"
            >
              {sending ? <SpinnerIcon className={styles.spinIcon} /> : <SendArrowIcon />}
            </button>
          </div>
        </div>
      </div>
      {contextDisplayLocation === 'composer' && contextPanel?.available && (
        <ComposerContextBar
          slot={contextPanel}
          showSpeed={contextShowSpeed}
          isRunning={isRunning}
          hasDraft={trimmed.length > 0}
          onRefresh={onRefreshContext}
          onRunCompact={
            onRunCompact ??
            (() => {
              handleInsertQuickPrompt('/compact ');
            })
          }
        />
      )}
    </form>
  );
}
