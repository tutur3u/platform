import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MindAiPatchRecord } from '@tuturuuu/types/db';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MindAiPanel } from './mind-ai-panel';

const mocks = vi.hoisted(() => ({
  applyMindAiPatch: vi.fn(),
  getMindBoardGraphSnapshot: vi.fn(),
  panelState: { messages: [], status: 'ready', visibleError: null },
  saveMindGraph: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));

vi.mock('@tuturuuu/internal-api/mind', () => ({
  applyMindAiPatch: mocks.applyMindAiPatch,
  getMindBoardGraphSnapshot: mocks.getMindBoardGraphSnapshot,
  saveMindGraph: mocks.saveMindGraph,
}));

vi.mock('./use-mind-ai-panel-state', () => ({
  useMindAiPanelState: () => mocks.panelState,
}));

vi.mock('./mind-ai-input', () => ({ MindAiInput: () => null }));
vi.mock('./mind-ai-panel-header', () => ({ MindAiPanelHeader: () => null }));
vi.mock('./mind-ai-panel-shell', () => ({
  MindAiPanelShell: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('./mind-ai-panel-content', () => ({
  MindAiPanelContent: ({
    onRetryLayoutRefresh,
    retryingLayoutRefresh,
  }: {
    onRetryLayoutRefresh?: () => void;
    retryingLayoutRefresh?: boolean;
  }) =>
    onRetryLayoutRefresh ? (
      <button
        disabled={retryingLayoutRefresh}
        onClick={onRetryLayoutRefresh}
        type="button"
      >
        retry layout
      </button>
    ) : null,
}));

const draft = {
  boardId: 'board-1',
  id: 'patch-1',
  patch: { operations: [] },
  status: 'draft',
  summary: 'Add milestones',
} as unknown as MindAiPatchRecord;

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MindAiPanel
        boardId="board-1"
        onToggleCollapsed={vi.fn()}
        patches={[draft]}
        wsId="ws-1"
      />
    </QueryClientProvider>
  );
}

const applyButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'ai.applyDraft' });
const retryButton = () =>
  screen.findByRole<HTMLButtonElement>('button', { name: 'retry layout' });

describe('MindAiPanel errors', () => {
  beforeEach(() => {
    mocks.applyMindAiPatch.mockReset();
    mocks.getMindBoardGraphSnapshot.mockReset();
    mocks.saveMindGraph.mockReset();
    mocks.toastError.mockReset();
  });

  it('shows one error and keeps the draft when it cannot be applied', async () => {
    mocks.applyMindAiPatch.mockRejectedValue(new Error('refused'));
    renderPanel();

    fireEvent.click(applyButton());

    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([['ai.errorTitle']])
    );
    await waitFor(() => expect(applyButton().disabled).toBe(false));

    fireEvent.click(applyButton());
    await waitFor(() =>
      expect(mocks.applyMindAiPatch).toHaveBeenCalledTimes(2)
    );
    expect(mocks.applyMindAiPatch).toHaveBeenLastCalledWith('ws-1', 'patch-1');
  });

  it('shows one error when the layout retry fails and can retry', async () => {
    mocks.applyMindAiPatch.mockResolvedValue({
      patch: { ...draft, status: 'applied' },
    });
    mocks.getMindBoardGraphSnapshot.mockRejectedValue(new Error('refused'));
    renderPanel();

    fireEvent.click(applyButton());
    fireEvent.click(await retryButton());

    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([
        ['ai.layoutRefreshErrorTitle'],
      ])
    );
    await waitFor(async () =>
      expect((await retryButton()).disabled).toBe(false)
    );

    const board = { edges: [], nodes: [] };
    mocks.getMindBoardGraphSnapshot.mockResolvedValue(board);
    mocks.saveMindGraph.mockResolvedValue(board);
    fireEvent.click(await retryButton());

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'retry layout' })).toBeNull()
    );
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  });
});
