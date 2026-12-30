import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { TaskActivitySection } from './TaskActivitySection';
import type { TaskTimelineEvent } from './taskHistoryTypes';

const events: TaskTimelineEvent[] = [
  {
    id: 'e1',
    type: 'comment_added',
    actor: { id: 'u1', displayName: 'Linh Nguyen' },
    at: '2026-12-26T10:00:00Z',
    comment: {
      id: 'c1',
      body: 'Ready for review ![Chart](https://cdn.example/c.png)',
    },
  },
  {
    id: 'e2',
    type: 'field_updated',
    fieldName: 'priority',
    actor: { id: 'u2', displayName: 'An Tran' },
    at: '2026-12-26T09:30:00Z',
  },
];

describe('TaskActivitySection', () => {
  test('renders loading, empty, error with retry, offline, and no-permission without leaking actors or buttons', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="loading"
          events={[]}
          canRevert
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-activity-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          events={[]}
          canRevert
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No activity yet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="error"
          events={[]}
          canRevert
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="empty"
          offline
          events={[]}
          canRevert
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-activity-offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="no-permission"
          offline
          events={events}
          canRevert
          hasMore
          onLoadMore={jest.fn()}
          onOpenRevert={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Activity')).toBeOnTheScreen();
    expect(screen.getByTestId('task-activity-no-permission')).toBeOnTheScreen();
    expect(screen.queryByText('Linh Nguyen')).toBeNull();
    expect(screen.queryByTestId('task-activity-revert-e2')).toBeNull();
    expect(screen.queryByTestId('task-activity-more')).toBeNull();
  });

  test('shows revert action only on restorable events when canRevert is granted and names unsupported comment content', async () => {
    const onOpenRevert = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          events={events}
          canRevert
          onOpenRevert={onOpenRevert}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(/Ready for review/)).toBeOnTheScreen();
    expect(screen.getByText(/Image not shown: Chart/)).toBeOnTheScreen();
    expect(screen.queryByTestId('task-activity-revert-e1')).toBeNull();
    await fireEvent.press(screen.getByTestId('task-activity-revert-e2'));
    expect(onOpenRevert).toHaveBeenCalledWith(events[1]);

    // Revoking canRevert immediately hides revert controls.
    await rerender(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          events={events}
          canRevert={false}
          onOpenRevert={onOpenRevert}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('task-activity-revert-e2')).toBeNull();
  });

  test('locks load more, surfaces refusal inline, and ignores late answers after scopeKey change', async () => {
    let resolveMore!: () => void;
    const onLoadMore = jest.fn(
      () =>
        new Promise<{ ok: false; reason: 'other'; message: string }>(
          (resolve) => {
            resolveMore = () =>
              resolve({
                ok: false,
                reason: 'other',
                message: 'Old page failed',
              });
          }
        )
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-1:ws-1"
          taskId="t-1"
          status="ready"
          events={events}
          canRevert={false}
          hasMore
          onLoadMore={onLoadMore}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('task-activity-more'));
    await fireEvent.press(screen.getByTestId('task-activity-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskActivitySection
          scopeKey="acct-2:ws-2"
          taskId="t-1"
          status="ready"
          events={events}
          canRevert={false}
          hasMore
          onLoadMore={onLoadMore}
        />
      </ThemeProvider>
    );

    await act(async () => {
      resolveMore();
      await Promise.resolve();
    });
    expect(screen.queryByText('Old page failed')).toBeNull();
  });
});
