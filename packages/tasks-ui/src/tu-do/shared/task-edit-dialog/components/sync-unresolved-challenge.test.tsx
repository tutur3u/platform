import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DescriptionSyncNotice } from './description-sync-notice';
import { getRealtimeSyncStatus } from './realtime-sync-status';
import { TaskSyncStatus } from './task-sync-status';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

const unresolved = {
  kind: 'challenge_unresolved' as const,
  code: 'REALTIME_CHALLENGE_UNRESOLVED',
  message: 'Realtime verification could not be confirmed.',
};

it('a challenge the probe could not settle reads as Sync stopped with Reload, never Retry', () => {
  const onReload = vi.fn();
  const onRetry = vi.fn();
  render(
    <>
      <TaskSyncStatus
        synced={false}
        connected={false}
        connectionState="stopped"
        joinFailure={unresolved}
        onRetryConnection={onRetry}
        onReload={onReload}
      />
      <DescriptionSyncNotice
        allowYjsSync
        isYjsSyncing={false}
        isYjsConnected={false}
        isYjsHydrationFailed={false}
        connectionState="stopped"
        joinFailure={unresolved}
        onRetry={onRetry}
        onReload={onReload}
      />
    </>
  );
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_stopped'
  );
  expect(screen.getAllByText('sync_verification_unconfirmed')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /retry/ })).toBeNull();
  const reloads = screen.getAllByRole('button', { name: /reload_page/ });
  expect(reloads).toHaveLength(2);
  for (const button of reloads) fireEvent.click(button);
  expect(onReload).toHaveBeenCalledTimes(2);
  expect(onRetry).not.toHaveBeenCalled();
});

it('any other stop keeps its Retry', () => {
  expect(
    getRealtimeSyncStatus({
      connected: false,
      synced: false,
      connectionState: 'stopped',
      joinFailureKind: 'auth',
    })
  ).toMatchObject({
    label: 'sync_stopped',
    detail: 'sync_stopped_description',
    canRetry: true,
    canReload: false,
  });
});
