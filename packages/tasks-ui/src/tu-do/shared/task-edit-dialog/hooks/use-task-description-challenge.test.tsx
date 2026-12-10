import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DescriptionSyncNotice } from '../components/description-sync-notice';
import { TaskSyncStatus } from '../components/task-sync-status';
import { useTaskDescriptionFallback } from './use-task-description-fallback';
import { useTaskDescriptionLiveSync } from './use-task-description-live-sync';

const live = vi.hoisted(() => ({
  retryConnection: vi.fn(),
  reload: vi.fn(),
  canVerify: true,
  failed: false,
  listeners: new Set<() => void>(),
}));

// The provider after the reviewer's scenario: the description GET succeeded
// (hydrated) and the join was refused with ABUSE_CHALLENGE_REQUIRED.
vi.mock('@tuturuuu/ui/hooks/use-yjs-collaboration', () => ({
  useYjsCollaboration: () => ({
    doc: null,
    awareness: null,
    provider: null,
    synced: false,
    hydrated: true,
    hydrationFailed: false,
    connected: false,
    connectionState: 'blocked',
    lastJoinFailure: {
      kind: 'challenge',
      status: 403,
      code: 'ABUSE_CHALLENGE_REQUIRED',
      message: 'Additional verification is required',
    },
    retryConnection: live.retryConnection,
  }),
}));
// The page-wide availability the real wrapper records when the check fails.
vi.mock('@tuturuuu/ui/custom/realtime-verification', async () => {
  const { useSyncExternalStore } = await import('react');
  const fail = () => {
    live.failed = true;
    for (const listener of live.listeners) listener();
  };
  return {
    useRealtimeVerificationAvailable: () =>
      useSyncExternalStore(
        (listener) => {
          live.listeners.add(listener);
          return () => live.listeners.delete(listener);
        },
        () => live.canVerify && !live.failed
      ),
    RealtimeVerificationChallenge: ({
      onToken,
    }: {
      onToken: (token: string) => void;
    }) => (
      <>
        <button type="button" onClick={() => onToken('solved-token')}>
          turnstile
        </button>
        <button type="button" onClick={fail}>
          turnstile-fails
        </button>
      </>
    ),
  };
});
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
}));

/** The task dialog's description wiring, with the header and editor notice. */
function Dialog() {
  const taskId = 'task-1';
  const [fallbackTaskId, setFallbackTaskId] = useState<string>();
  const editedRef = useRef(false);
  const sync = useTaskDescriptionLiveSync({
    taskId,
    isOpen: true,
    isCreateMode: false,
    realtimeEnabled: true,
    fallbackTaskId,
    setFallbackTaskId,
    editedRef,
    user: { id: 'u', name: 'U', color: 'blue' },
    workspaceTier: 'PRO',
    loadDocumentState: async () => null,
    saveDocumentState: async () => true,
  });
  const descriptionRealtimeEnabled = fallbackTaskId !== taskId;
  useTaskDescriptionFallback({
    taskId: descriptionRealtimeEnabled ? taskId : undefined,
    ready: sync.hydrated && sync.connected,
    hydrationFailed: sync.hydrationFailed,
    setFallbackTaskId,
  });
  return (
    <>
      <span data-testid="fallback">{String(sync.isDescriptionFallback)}</span>
      <TaskSyncStatus
        synced={sync.liveSynced}
        connected={sync.liveConnected}
        connectionState={sync.connectionState}
        joinFailure={sync.lastJoinFailure}
        descriptionFallback={sync.isDescriptionFallback}
        onRetryConnection={sync.retryConnection}
        onReload={live.reload}
      />
      <DescriptionSyncNotice
        allowYjsSync={descriptionRealtimeEnabled}
        isYjsSyncing={descriptionRealtimeEnabled && !sync.hydrated}
        isYjsConnected={sync.connected}
        isYjsHydrationFailed={sync.hydrationFailed}
        connectionState={sync.connectionState}
        joinFailure={sync.lastJoinFailure}
        onRetry={sync.retryConnection}
        onReload={live.reload}
      />
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  live.retryConnection.mockClear();
  live.reload.mockClear();
  live.canVerify = true;
  live.failed = false;
});
afterEach(() => vi.useRealTimers());

it('keeps the challenge reachable after the board-data fallback and retries only with its token', () => {
  render(<Dialog />);
  expect(screen.getByText('turnstile')).toBeTruthy();

  act(() => {
    vi.advanceTimersByTime(2_500);
  });
  expect(screen.getByTestId('fallback').textContent).toBe('true');
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_blocked'
  );

  // No tokenless Retry anywhere while blocked.
  expect(screen.queryByRole('button', { name: /retry/ })).toBeNull();

  fireEvent.click(screen.getByText('turnstile'));
  expect(live.retryConnection).toHaveBeenCalledExactlyOnceWith('solved-token');
});

it('shows a stopped state with Reload when the check cannot render here', () => {
  live.canVerify = false;
  render(<Dialog />);
  act(() => {
    vi.advanceTimersByTime(2_500);
  });
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_stopped'
  );
  expect(screen.getByText('sync_verification_unavailable')).toBeTruthy();
  // One Reload in the header, one in the description; no tokenless Retry.
  expect(screen.getAllByRole('button', { name: /reload_page/ })).toHaveLength(
    2
  );
  expect(screen.queryByRole('button', { name: /retry/ })).toBeNull();
  expect(screen.queryByText('turnstile')).toBeNull();
  expect(live.retryConnection).not.toHaveBeenCalled();
});

it('falls back to Reload when the check fails to load', () => {
  render(<Dialog />);
  fireEvent.click(screen.getByText('turnstile-fails'));
  expect(screen.queryByText('turnstile')).toBeNull();
  expect(screen.getByText('sync_verification_unavailable')).toBeTruthy();
  // The header reads the same failure: stopped, with its own Reload.
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_stopped'
  );
  expect(screen.getAllByRole('button', { name: /reload_page/ })).toHaveLength(
    2
  );
  expect(live.retryConnection).not.toHaveBeenCalled();
});
