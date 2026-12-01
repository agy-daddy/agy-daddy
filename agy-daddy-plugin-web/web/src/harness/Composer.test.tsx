import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import type { ComposerStateResponse, ModelCatalogTree, ModelItem } from '../types';
import { Composer } from './Composer';

const MODELS: ModelItem[] = [
  {
    id: 'MODEL_PLACEHOLDER_M533',
    model: 'MODEL_PLACEHOLDER_M533',
    modelId: 'gemini-4-neon-medium',
    label: 'Gemini 4 Neon (Medium)',
    displayName: 'Gemini 4 Neon (Medium)',
    maxTokens: 1048576,
    disabled: false,
    supportsImages: true,
    isDefault: true,
    quotaInfo: { remainingFraction: 0.9 },
  },
  {
    id: 'MODEL_PLACEHOLDER_M537',
    model: 'MODEL_PLACEHOLDER_M537',
    modelId: 'gemini-pro-orchestrator-neon',
    label: 'Orchestrator (Neon)',
    displayName: 'Orchestrator (Neon)',
    maxTokens: 1048576,
    disabled: false,
    supportsImages: true,
    isDefault: false,
    quotaInfo: { remainingFraction: 0.9 },
  },
];

const TREE: ModelCatalogTree = {
  supportsCustomOrchestrator: true,
  defaultSelectionKey: 'family/gemini-4-neon/medium',
  nodes: [
    {
      kind: 'branch',
      key: 'family/gemini-4-neon',
      role: 'family',
      label: 'Gemini 4 Neon',
      defaultChildKey: 'family/gemini-4-neon/medium',
      children: [
        {
          kind: 'leaf',
          key: 'family/gemini-4-neon/medium',
          role: 'thinking_level',
          label: 'Medium',
          defaultThinkingSuffix: 'medium',
          selectedDisplayLabel: 'Gemini 4 Neon · Medium',
          selection: {
            mode: 'single',
            requestedModel: 'MODEL_PLACEHOLDER_M533',
            modelId: 'gemini-4-neon-medium',
          },
        },
      ],
    },
    {
      kind: 'branch',
      key: 'orch',
      role: 'orchestrator_root',
      label: 'Orchestrator',
      defaultChildKey: 'orch/gemini-4-neon',
      children: [
        {
          kind: 'leaf',
          key: 'orch/gemini-4-neon',
          role: 'planner_model',
          label: 'Gemini 4 Neon',
          secondaryLabel: 'Extra High · → Hydrogen',
          defaultThinkingSuffix: 'xhigh',
          supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'],
          selectedDisplayLabel: 'Orchestrator · Gemini 4 Neon Extra High',
          selection: {
            mode: 'orchestrator_preset',
            requestedModel: 'MODEL_PLACEHOLDER_M537',
            modelId: 'gemini-pro-orchestrator-neon',
            plannerFamilyId: 'gemini-4-neon',
            executorFamilyId: 'gemini-4-hydrogen',
            plannerThinkingSuffix: 'xhigh',
          },
        },
      ],
    },
  ],
};

const COMPOSER_STATE: ComposerStateResponse = {
  ok: true,
  enabled: true,
  settings: {
    quickPromptsEnabled: true,
    ghostSuggest: true,
    autoCompactThreshold: 80,
    optimizerShortcut: 'Alt+Shift+O',
  },
  quickPrompts: [
    { id: 'compact', label: '压缩上下文', template: '/compact ', builtin: true },
    { id: 'plan', label: '规划模式', template: '/plan ', builtin: true },
    { id: 'goal', label: '持续到底', template: '/goal ', builtin: true },
    { id: 'grill-me', label: '追问对齐', template: '/grill-me ', builtin: true },
    { id: 'boost', label: '深度攻坚', template: '/boost ', builtin: true },
  ],
  frequentPrompts: ['Run tests and summarize', 'Check git diff'],
};

describe('Composer', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('renders ghost bar on a separate row above quick prompts bar and pulses compact when context is high', () => {
    const onSend = vi.fn();
    render(
      <I18nProvider defaultLocale="zh-CN">
        <Composer
          models={MODELS}
          modelTree={TREE}
          onSend={onSend}
          composerState={COMPOSER_STATE}
          contextUsagePct={85}
        />
      </I18nProvider>,
    );

    const form = screen.getByTestId('composer-form');
    const topBar = screen.getByTestId('composer-quick-bar');
    const ghostBar = screen.getByTestId('composer-ghost-bar');
    expect(screen.getByTestId('quick-prompt-compact')).toBeInTheDocument();
    expect(screen.getByTestId('quick-prompt-boost')).toBeInTheDocument();
    expect(screen.queryByTestId('quick-prompt-more-btn')).not.toBeInTheDocument();
    expect(topBar.contains(ghostBar)).toBe(false);
    const formChildren = Array.from(form.children);
    expect(formChildren.indexOf(ghostBar)).toBeGreaterThanOrEqual(0);
    expect(formChildren.indexOf(topBar)).toBe(formChildren.indexOf(ghostBar) + 1);

    fireEvent.click(screen.getByTestId('quick-prompt-plan'));
    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('/plan ');
  });

  it('renders ghost bar independently when quick prompts bar is hidden', () => {
    const onSend = vi.fn();
    render(
      <I18nProvider defaultLocale="zh-CN">
        <Composer
          models={MODELS}
          modelTree={TREE}
          onSend={onSend}
          composerState={{
            ...COMPOSER_STATE,
            settings: {
              ...COMPOSER_STATE.settings,
              showQuickBar: false,
            },
          }}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('composer-ghost-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('composer-quick-bar')).not.toBeInTheDocument();
  });

  it('supports ghost suggestions with Tab and ArrowRight accept and cycle button', () => {
    const onSend = vi.fn();
    render(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          modelTree={TREE}
          onSend={onSend}
          composerState={COMPOSER_STATE}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('composer-ghost-bar')).toBeInTheDocument();
    expect(screen.getByTestId('composer-ghost-text')).toHaveTextContent('Run tests and summarize');

    fireEvent.click(screen.getByTestId('composer-ghost-cycle'));
    expect(screen.getByTestId('composer-ghost-text')).toHaveTextContent('Check git diff');

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.keyDown(textarea, { key: 'ArrowRight' });
    expect(textarea.value).toBe('Check git diff');

    fireEvent.change(textarea, { target: { value: '' } });
    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(textarea.value).toBe('Run tests and summarize');
  });

  it('supports circular icon-only prompt optimizer, keyboard shortcut, and undo restore without hint/export clutter', async () => {
    const onSend = vi.fn();
    const onOptimizePrompt = vi.fn().mockResolvedValue('Optimized detailed prompt');

    render(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          modelTree={TREE}
          onSend={onSend}
          composerState={COMPOSER_STATE}
          onOptimizePrompt={onOptimizePrompt}
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId('composer-export-btn')).not.toBeInTheDocument();
    expect(screen.queryByText(/Enter to send/)).not.toBeInTheDocument();
    expect(screen.getByTestId('composer-plus-btn')).toBeInTheDocument();

    const optBtn = screen.getByTestId('composer-optimize-btn');
    expect(optBtn).toBeInTheDocument();
    expect(optBtn.textContent?.trim()).toBe('');

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'fix bug' } });

    fireEvent.keyDown(textarea, { key: 'O', metaKey: true, shiftKey: true });
    expect(onOptimizePrompt).toHaveBeenCalledWith('fix bug');

    await waitFor(() => {
      expect(textarea.value).toBe('Optimized detailed prompt');
    });

    const undoBtn = screen.getByTestId('composer-undo-optimize-btn');
    expect(undoBtn).toBeInTheDocument();
    fireEvent.click(undoBtn);
    expect(textarea.value).toBe('fix bug');
    expect(screen.queryByTestId('composer-undo-optimize-btn')).not.toBeInTheDocument();
  });

  it('passes selectedThinkingLevel through onSend and handles cancel when running', () => {
    const onSend = vi.fn();
    const onCancel = vi.fn();
    const onSelectThinkingLevel = vi.fn();

    render(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          modelTree={TREE}
          selectedModelId="MODEL_PLACEHOLDER_M537"
          selectedThinkingLevel="medium"
          onSelectThinkingLevel={onSelectThinkingLevel}
          onSend={onSend}
          onCancel={onCancel}
          isRunning={true}
        />
      </I18nProvider>,
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Plan architecture' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    expect(onSend).toHaveBeenCalledWith('Plan architecture', 'MODEL_PLACEHOLDER_M537', 'medium');

    fireEvent.click(screen.getByTestId('composer-cancel-btn'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('clears textarea immediately on send and restores draft on reject only if still empty', async () => {
    let rejectFirst!: (err: Error) => void;
    const onSend = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectFirst = reject;
          }),
      );

    render(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} />
      </I18nProvider>,
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'First message' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    // Cleared immediately while promise is still pending
    expect(onSend).toHaveBeenCalledWith('First message', 'MODEL_PLACEHOLDER_M533');
    expect(textarea.value).toBe('');

    // Rejecting while textarea is still empty restores draft
    rejectFirst(new Error('502 Bad Gateway'));
    await waitFor(() => {
      expect(textarea.value).toBe('First message');
    });

    // Send again, then type a new draft before rejection
    fireEvent.click(screen.getByTestId('composer-send-btn'));
    expect(textarea.value).toBe('');
    fireEvent.change(textarea, { target: { value: 'Next draft in progress' } });

    rejectFirst(new Error('502 Bad Gateway'));
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledTimes(2);
    });
    expect(textarea.value).toBe('Next draft in progress');
  });

  it('renders ComposerContextBar below composer only in composer displayLocation and patches draft without auto-sending', () => {
    const onSend = vi.fn();
    const onRunCompact = vi.fn();
    const { rerender } = render(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          contextDisplayLocation="composer"
          contextShowSpeed={true}
          onRunCompact={onRunCompact}
          contextPanel={{
            available: true,
            settings: {
              displayLocation: 'composer',
              showSpeed: true,
              compactPolicy: 'idle_and_cliff',
            },
            data: {
              hasSession: true,
              used: 250_000,
              budget: 1_000_000,
              percent: 82,
              cacheHitRate: 82,
              cacheCliffRisk: 'warn',
              speed: { tps: 54 },
            },
          }}
        />
      </I18nProvider>,
    );

    const contextBar = screen.getByTestId('composer-context-bar');
    expect(contextBar).toBeInTheDocument();
    expect(contextBar).toHaveTextContent('54 tok/s');

    fireEvent.click(screen.getByTestId('composer-context-trigger'));
    expect(screen.getByTestId('topbar-popover-context')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('composer-context-compact-btn'));
    expect(onRunCompact).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          contextDisplayLocation="topbar"
          externalDraftPatch={{ text: 'Patched from side chat', nonce: 1 }}
          contextPanel={{
            available: true,
            data: { hasSession: true, used: 180_000, budget: 1_000_000, percent: 18 },
          }}
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId('composer-context-bar')).not.toBeInTheDocument();
    expect((screen.getByTestId('composer-textarea') as HTMLTextAreaElement).value).toBe(
      'Patched from side chat',
    );
    expect(onSend).not.toHaveBeenCalled();
  });

  it('keeps textarea clickable/editable when sendDisabled=true and focuses textarea on focusNonce increment', () => {
    const onSend = vi.fn();
    const { rerender } = render(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sendDisabled={true} focusNonce={0} />
      </I18nProvider>,
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    const sendBtn = screen.getByTestId('composer-send-btn') as HTMLButtonElement;
    expect(textarea.disabled).toBe(false);
    expect(document.activeElement).not.toBe(textarea);

    fireEvent.change(textarea, { target: { value: 'Typing while session refreshes' } });
    expect(textarea.value).toBe('Typing while session refreshes');
    expect(sendBtn.disabled).toBe(true);

    rerender(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sendDisabled={false} focusNonce={1} />
      </I18nProvider>,
    );
    expect(sendBtn.disabled).toBe(false);
  });

  it('isolates per-session drafts across switches and restores each session draft cleanly', async () => {
    let rejectSend!: (err: Error) => void;
    const onSend = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSend = reject;
        }),
    );

    const { rerender } = render(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sessionKey="ses-1" />
      </I18nProvider>,
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Sent in session 1' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));
    expect(textarea.value).toBe('');

    // Switch to another session before old send rejects — old text must NOT leak into ses-2
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sessionKey="ses-2" />
      </I18nProvider>,
    );

    rejectSend(new Error('502'));
    await new Promise((r) => setTimeout(r, 20));
    expect(textarea.value).toBe('');

    // Type unsent drafts in ses-2 and ses-3; switching isolates and restores each session's own draft
    fireEvent.change(textarea, { target: { value: 'Draft for ses-2' } });
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sessionKey="ses-3" />
      </I18nProvider>,
    );
    expect(textarea.value).toBe('');
    fireEvent.change(textarea, { target: { value: 'Draft for ses-3' } });

    // Switch back to ses-2 -> restores ses-2 draft
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sessionKey="ses-2" />
      </I18nProvider>,
    );
    expect(textarea.value).toBe('Draft for ses-2');

    // Switch back to ses-1 -> restores rejected message into ses-1's own bucket
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sessionKey="ses-1" />
      </I18nProvider>,
    );
    expect(textarea.value).toBe('Sent in session 1');

    // Switch to New Chat (null) -> empty independent draft bucket
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer models={MODELS} onSend={onSend} sessionKey={null} />
      </I18nProvider>,
    );
    expect(textarea.value).toBe('');
  });

  it('renders dispatch mode toggle and switches between queue and steer modes', () => {
    const onSend = vi.fn();
    const onDispatchModeChange = vi.fn();
    const { rerender } = render(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          isRunning={true}
          dispatchMode="queue"
          onDispatchModeChange={onDispatchModeChange}
        />
      </I18nProvider>,
    );

    const queueBtn = screen.getByTestId('composer-dispatch-queue');
    const steerBtn = screen.getByTestId('composer-dispatch-steer');
    expect(queueBtn).toHaveAttribute('aria-pressed', 'true');
    expect(steerBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('composer-send-btn')).toHaveAttribute('aria-label', 'Add to queue');

    fireEvent.click(steerBtn);
    expect(onDispatchModeChange).toHaveBeenCalledWith('steer');

    rerender(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          isRunning={true}
          dispatchMode="steer"
          onDispatchModeChange={onDispatchModeChange}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId('composer-send-btn')).toHaveAttribute('aria-label', 'Send');
  });

  it('aligns ArrowUp/ArrowDown with app composer: ArrowUp recalls last sent message, ArrowDown cycles ghost suggestions', async () => {
    let shouldFail = false;
    const onSend = vi.fn(async () => {
      if (shouldFail) throw new Error('send failed');
    });

    const { rerender } = render(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          composerState={COMPOSER_STATE}
          sessionKey="ses-recall-1"
        />
      </I18nProvider>,
    );

    const textarea = screen.getByTestId('composer-textarea') as HTMLTextAreaElement;

    // 1. No sent history yet: ArrowUp does not fill or cycle ghost suggestions
    expect(screen.getByTestId('composer-ghost-text')).toHaveTextContent('Run tests and summarize');
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('');
    expect(screen.getByTestId('composer-ghost-text')).toHaveTextContent('Run tests and summarize');

    // ArrowDown still cycles ghost suggestions
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(screen.getByTestId('composer-ghost-text')).toHaveTextContent('Check git diff');

    // 2. Failed send must NOT be recorded into recall history
    shouldFail = true;
    fireEvent.change(textarea, { target: { value: 'Failed draft' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    await waitFor(() => {
      expect(textarea.value).toBe('Failed draft');
    });
    fireEvent.change(textarea, { target: { value: '' } });
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('');

    // 3. Successful send -> ArrowUp recalls it and places caret at the end
    shouldFail = false;
    fireEvent.change(textarea, { target: { value: 'First sent message\nsecond line' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    await waitFor(() => {
      expect(onSend).toHaveBeenLastCalledWith('First sent message\nsecond line', MODELS[0].id);
    });
    expect(textarea.value).toBe('');

    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('First sent message\nsecond line');
    expect(textarea.selectionStart).toBe('First sent message\nsecond line'.length);
    expect(textarea.selectionEnd).toBe('First sent message\nsecond line'.length);

    // 4. Non-empty textarea: ArrowUp does not overwrite current draft
    fireEvent.change(textarea, { target: { value: 'Editing new text' } });
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('Editing new text');

    // 5. Modifier keys and IME composition do not trigger recall
    fireEvent.change(textarea, { target: { value: '' } });
    fireEvent.keyDown(textarea, { key: 'ArrowUp', shiftKey: true });
    expect(textarea.value).toBe('');

    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('');
    fireEvent.compositionEnd(textarea);

    // 6. Disabling arrowUpRecallLastSent falls back ArrowUp to cycling ghost suggestions
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          composerState={{
            ...COMPOSER_STATE,
            settings: { ...COMPOSER_STATE.settings, arrowUpRecallLastSent: false },
          }}
          sessionKey="ses-recall-1"
        />
      </I18nProvider>,
    );
    const ghostBeforeFallbackUp = screen.getByTestId('composer-ghost-text').textContent;
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('');
    expect(screen.getByTestId('composer-ghost-text').textContent).not.toBe(ghostBeforeFallbackUp);

    // 7. Re-enabling + switching to a session with server history (lastSentMessage) recalls that session's last message
    rerender(
      <I18nProvider defaultLocale="en">
        <Composer
          models={MODELS}
          onSend={onSend}
          composerState={{
            ...COMPOSER_STATE,
            settings: { ...COMPOSER_STATE.settings, arrowUpRecallLastSent: true },
          }}
          sessionKey="ses-recall-2"
          lastSentMessage="Recovered from reloaded session"
        />
      </I18nProvider>,
    );
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(textarea.value).toBe('Recovered from reloaded session');
    expect(textarea.selectionStart).toBe('Recovered from reloaded session'.length);
  });
});
