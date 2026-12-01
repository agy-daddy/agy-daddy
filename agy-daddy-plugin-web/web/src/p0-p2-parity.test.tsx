import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GitDiffPanel, buildSplitDiffRows, parseUnifiedDiff } from './dock/GitDiffPanel';
import { ChatNavDock } from './harness/ChatNavDock';
import { Composer } from './harness/Composer';
import { MarkdownContent } from './harness/MarkdownContent';
import { SessionEventCard } from './harness/SessionEventCard';
import { TopbarCapsules } from './host-admin/TopbarCapsules';
import { TopbarPopover } from './host-admin/TopbarPopover';
import type { ModelItem, SessionEvent, TopbarPanels } from './types';

const MODELS: ModelItem[] = [
  {
    id: 'm1',
    model: 'm1',
    label: 'Gemini 2.5 Pro',
    displayName: 'Gemini 2.5 Pro',
    maxTokens: 1000000,
    disabled: false,
    supportsImages: true,
    isDefault: true,
    quotaInfo: null,
  },
];

describe('P0–P2 Web Parity Features', () => {
  it('P0-1: SessionEventCard supports interactive step approval (allow/allow-always/deny)', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const ev: SessionEvent = {
      seq: 7,
      kind: 'command',
      status: 'pending',
      rawType: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      payload: { commandLine: 'npm test', cwd: '/repo' },
    };

    render(<SessionEventCard event={ev} onApproveStep={onApprove} />);

    expect(screen.getByTestId('pending-approval-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('approve-step-allow-btn'));
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(7, 'allow'));

    fireEvent.click(screen.getByTestId('approve-step-allow-always-btn'));
    await waitFor(() =>
      expect(onApprove).toHaveBeenCalledWith(7, 'allow', { scope: 'PERMISSION_SCOPE_SESSION' }),
    );

    fireEvent.click(screen.getByTestId('approve-step-deny-btn'));
    await waitFor(() => expect(onApprove).toHaveBeenCalledWith(7, 'deny'));
  });

  it('P0-1: SessionEventCard supports interactive ask_question selection, write-in, and submit', async () => {
    const onAnswer = vi.fn().mockResolvedValue(undefined);
    const ev: SessionEvent = {
      seq: 9,
      kind: 'ask_question',
      status: 'pending',
      rawType: 'CORTEX_STEP_TYPE_ASK_USER_QUESTION',
      payload: {
        questions: [
          {
            question: 'Which build mode?',
            isMultiSelect: false,
            options: [{ id: 'fast', label: 'Fast' }, { id: 'full', label: 'Full' }],
          },
        ],
      },
    };

    render(<SessionEventCard event={ev} onAnswerQuestion={onAnswer} />);

    expect(screen.getByTestId('ask-question-form')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ask-question-opt-0-fast'));
    fireEvent.change(screen.getByTestId('ask-question-writein-0'), { target: { value: 'prefer cached' } });
    fireEvent.click(screen.getByTestId('ask-question-submit-btn'));

    await waitFor(() =>
      expect(onAnswer).toHaveBeenCalledWith(
        9,
        [
          {
            index: 0,
            question: 'Which build mode?',
            isMultiSelect: false,
            selectedOptionIds: ['fast'],
            writeInResponse: 'prefer cached',
            skipped: false,
          },
        ],
        { cancelled: false },
      ),
    );
  });

  it('P0-2: Composer attaches text files and passes attachments on send', async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<Composer models={MODELS} onSend={onSend} />);

    const input = screen.getByTestId('composer-file-input') as HTMLInputElement;
    const textFile = new File(['console.log(1);'], 'demo.ts', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [textFile] } });

    await waitFor(() => expect(screen.getByTestId('composer-attachments')).toBeInTheDocument());
    expect(screen.getByTestId('composer-attachment-file')).toHaveTextContent('demo.ts');

    fireEvent.click(screen.getByTestId('composer-send-btn'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const callArgs = onSend.mock.calls[0];
    expect(Array.isArray(callArgs[3])).toBe(true);
    expect(callArgs[3][0].name).toBe('demo.ts');
    expect(callArgs[3][0].textContent).toBe('console.log(1);');
  });

  it('P1-2: Quota capsule consumes quotaDisplayMode=used, countdownMode, and capsuleColorRules', () => {
    const panels: TopbarPanels = {
      context: { available: false },
      usage: { available: false },
      quota: {
        available: true,
        source: 'service',
        data: {
          gemini: { remainingFraction: 0.2 },
          claude: { remainingFraction: 0.7 },
          pools: [
            {
              id: 'gemini',
              title: 'Gemini',
              fiveHourBucket: { remainingFraction: 0.2, countdownText: '1h 20m' },
            },
          ],
        },
        settings: {
          quotaDisplayMode: 'used',
          topbarCountdownMode: '5h',
          capsuleColorRules: ['gemini:used>=75:#8b5cf6'],
        } as unknown as TopbarPanels['quota']['settings'],
      },
    };

    const { container } = render(<TopbarCapsules panels={panels} />);
    const quotaBtn = container.querySelector('[data-capsule="quota"]') as HTMLButtonElement;
    expect(quotaBtn).toBeTruthy();
    expect(quotaBtn.textContent).toContain('G 80%');
    expect(quotaBtn.textContent).toContain('C 30%');
    expect(quotaBtn.textContent).toContain('5H:1h 20m');
    expect(quotaBtn.style.borderColor).toBe('rgb(139, 92, 246)');
  });

  it('P1-2: Usage popover renders 52-week heatmap, ROI banner, and currency toggle', () => {
    render(
      <TopbarPopover
        kind="usage"
        slot={{
          available: true,
          data: {
            currency: 'USD',
            ultraSubTier: 'pro',
            periods: {
              today: { totalUsd: 4.5, totalTokens: 50000 },
              days30: { totalUsd: 60, totalTokens: 500000 },
            },
            heatmap: {
              weeks: 52,
              days: [
                { date: '2026-11-30', level: 2, tokens: 10000, costUsd: 1.2, calls: 5 },
                { date: '2026-12-01', level: 4, tokens: 40000, costUsd: 4.5, calls: 12 },
              ],
            },
          },
        }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByTestId('usage-roi-banner')).toHaveTextContent('3.0x');
    expect(screen.getByTestId('usage-heatmap-52w')).toBeInTheDocument();
    expect(screen.getByTestId('usage-currency-toggle')).toBeInTheDocument();
  });

  it('P2: MarkdownContent code fence folds and expands', () => {
    render(<MarkdownContent text={'```ts\nconst a = 1;\nconst b = 2;\n```'} />);
    const btn = screen.getByTestId('code-fold-btn');
    expect(screen.getByText(/const a = 1/)).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByText(/const a = 1/)).not.toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByText(/const a = 1/)).toBeInTheDocument();
  });

  it('P2: ChatNavDock opens outline rail and jumps to selected turn', () => {
    const onJump = vi.fn();
    const events: SessionEvent[] = [
      { seq: 1, kind: 'user', status: 'done', rawType: 'USER', payload: { text: 'First question' } },
      { seq: 2, kind: 'user', status: 'done', rawType: 'USER', payload: { text: 'Second question' } },
    ];
    render(<ChatNavDock events={events} onJumpToEventSeq={onJump} />);
    fireEvent.click(screen.getByTestId('chat-nav-outline-toggle'));
    expect(screen.getByTestId('chat-outline-panel')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chat-outline-item-1'));
    expect(onJump).toHaveBeenCalledWith(1);
  });

  it('P2: buildSplitDiffRows pairs deletions and additions side-by-side', () => {
    const sections = parseUnifiedDiff(
      'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-oldLine\n+newLine\n sameLine',
    );
    const rows = buildSplitDiffRows(sections[0].lines);
    const pairRow = rows.find((r) => r.type === 'pair' && r.left?.kind === 'del');
    expect(pairRow?.left?.text).toBe('-oldLine');
    expect(pairRow?.right?.text).toBe('+newLine');
    expect(GitDiffPanel).toBeDefined();
  });
});
