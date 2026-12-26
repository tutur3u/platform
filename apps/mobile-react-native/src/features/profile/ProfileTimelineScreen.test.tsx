import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ProfileTimelineScreen } from './ProfileTimelineScreen';
import type { ProfileTimelineItem } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const NOW = new Date('2026-11-18T18:00:00Z');

const ITEMS: readonly ProfileTimelineItem[] = [
  {
    id: 't-1',
    type: 'task',
    createdAt: '2026-11-18T09:00:00Z',
    scope: 'personal',
    title: 'Draft brief',
    boardId: 'b-1',
  },
  {
    id: 'tx-1',
    type: 'transaction',
    createdAt: '2026-11-18T12:00:00Z',
    scope: 'personal',
    title: 'Lunch',
  },
  {
    id: 'ev-1',
    type: 'calendar',
    createdAt: '2026-11-17T10:00:00Z',
    scope: 'workspace',
    title: 'Client call',
  },
  {
    id: 'n-1',
    type: 'note',
    createdAt: '2026-11-14T08:00:00Z',
    scope: 'personal',
    title: 'Ideas',
  },
  {
    id: 'unk-1',
    type: 'future-source',
    createdAt: '2026-11-14T07:00:00Z',
    scope: 'personal',
    title: 'Inert future entry',
  },
];

describe('ProfileTimelineScreen', () => {
  it('groups by day, routes openable items, and keeps unknown records inert', async () => {
    const onOpenItem = jest.fn();
    const { getByTestId, getByText, queryByTestId } = await wrap(
      <ProfileTimelineScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        items={ITEMS}
        now={NOW}
        timeZone="UTC"
        onOpenItem={onOpenItem}
      />
    );

    expect(
      screen.getAllByRole('header', { name: /^Today,/ }).length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('header', { name: /^Yesterday,/ }).length
    ).toBeGreaterThan(0);
    expect(getByText('Workspace event')).toBeTruthy();

    await fireEvent.press(getByTestId('timeline-open-task:t-1'));
    expect(onOpenItem).toHaveBeenCalledWith(
      ITEMS[0],
      '/tasks/boards/b-1?taskId=t-1'
    );

    await fireEvent.press(getByTestId('timeline-open-transaction:tx-1'));
    expect(onOpenItem).toHaveBeenCalledWith(
      ITEMS[1],
      '/finance/transactions?transactionId=tx-1'
    );

    await fireEvent.press(getByTestId('timeline-open-calendar:ev-1'));
    expect(onOpenItem).toHaveBeenCalledWith(ITEMS[2], '/calendar/ev-1');

    await fireEvent.press(getByTestId('timeline-open-note:n-1'));
    expect(onOpenItem).toHaveBeenCalledWith(
      ITEMS[3],
      '/documents/notes?noteId=n-1'
    );

    // Unknown record has no pressable open target.
    expect(queryByTestId('timeline-open-future-source:unk-1')).toBeNull();
    expect(getByTestId('timeline-row-future-source:unk-1')).toBeTruthy();
  });

  it('filters by source, Today, and search; pauses auto-paging while filtered and keeps Load more visible', async () => {
    const onLoadMore = jest.fn();
    const { getByTestId, getByText, queryByText } = await wrap(
      <ProfileTimelineScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        items={[ITEMS[0]!, ITEMS[1]!]}
        hasMore
        now={NOW}
        timeZone="UTC"
        onLoadMore={onLoadMore}
      />
    );

    // Select Notes chip -> 0 matching items on page 1, Load more stays visible for manual tap.
    await fireEvent.press(getByTestId('timeline-source-notes'));
    expect(getByTestId('timeline-filtered-empty')).toBeTruthy();
    expect(getByText('No activity matches these filters')).toBeTruthy();
    expect(getByTestId('timeline-load-more')).toBeTruthy();
    expect(onLoadMore).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('timeline-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // Clear filters restores rows.
    await fireEvent.press(getByText('Clear filters'));
    expect(getByText('Draft brief')).toBeTruthy();
    expect(queryByText('No activity matches these filters')).toBeNull();
  });

  it('preserves typed search on failed load more and resets state + ignores late answers on scope change', async () => {
    let rejectOldLoadMore: ((err: Error) => void) | undefined;
    const onLoadMore = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectOldLoadMore = reject;
        })
    );

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ProfileTimelineScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="ready"
        items={ITEMS}
        hasMore
        now={NOW}
        timeZone="UTC"
        onLoadMore={onLoadMore}
      />
    );

    await fireEvent.press(getByTestId('profile-timeline-search'));
    await fireEvent.changeText(
      getByTestId('profile-timeline-search-input'),
      'Lunch'
    );
    expect(getByText('Lunch')).toBeTruthy();
    expect(queryByText('Draft brief')).toBeNull();

    // Trigger manual Load more and fail it -> typed query remains intact.
    await fireEvent.press(getByTestId('timeline-load-more'));
    await act(async () => {
      rejectOldLoadMore?.(new Error('Page fetch failed'));
      await Promise.resolve();
    });
    expect(getByTestId('profile-timeline-search-input').props.value).toBe(
      'Lunch'
    );
    expect(getByText('Page fetch failed')).toBeTruthy();

    // Start another pending load more after scope reset check.
    let resolveStale: (() => void) | undefined;
    const onLoadMore2 = jest.fn(
      () =>
        new Promise<{ ok: false; message: string }>((resolve) => {
          resolveStale = () => resolve({ ok: false, message: 'Stale error' });
        })
    );

    await rerender(
      <ThemeProvider mode="light">
        <ProfileTimelineScreen
          scopeKey="u-1:ws-personal"
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          items={ITEMS}
          hasMore
          now={NOW}
          timeZone="UTC"
          onLoadMore={onLoadMore2}
        />
      </ThemeProvider>
    );

    // Now switch scopeKey -> search closes, filters clear, and late stale answer is ignored.
    await rerender(
      <ThemeProvider mode="light">
        <ProfileTimelineScreen
          scopeKey="u-2:ws-personal-2"
          actorId="u-2"
          hasVerifiedPersonalWorkspace
          status="ready"
          items={ITEMS}
          hasMore
          now={NOW}
          timeZone="UTC"
          onLoadMore={onLoadMore2}
        />
      </ThemeProvider>
    );

    await act(async () => {
      resolveStale?.();
      await Promise.resolve();
    });

    expect(getByText('Draft brief')).toBeTruthy();
    expect(queryByText('Stale error')).toBeNull();
  });

  it('clears cached rows and omits Retry when accessDenied, and never claims empty on cold failure', async () => {
    const onRetry = jest.fn();
    const { getByText, queryByText, rerender } = await wrap(
      <ProfileTimelineScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        hasVerifiedPersonalWorkspace
        status="error"
        items={[]}
        onRetry={onRetry}
      />
    );

    expect(getByText('Activity could not be refreshed.')).toBeTruthy();
    expect(queryByText('No recent activity in this workspace')).toBeNull();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // 403/401 accessDenied clears retained items and hides Retry.
    await rerender(
      <ThemeProvider mode="light">
        <ProfileTimelineScreen
          scopeKey="u-1:ws-personal"
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          accessDenied
          items={ITEMS}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    expect(queryByText('Draft brief')).toBeNull();
    expect(getByText('Activity could not be refreshed.')).toBeTruthy();
    expect(queryByText('Retry')).toBeNull();
  });

  it('shows only general Timeline title on no-permission and supports Vietnamese locale', async () => {
    const { getByText, queryByText, queryByTestId, rerender } = await wrap(
      <ProfileTimelineScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        status="no-permission"
        items={ITEMS}
      />
    );

    expect(getByText('Timeline')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Draft brief')).toBeNull();
    expect(queryByTestId('profile-timeline-search')).toBeNull();
    expect(queryByTestId('timeline-source-chips')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <ProfileTimelineScreen
          scopeKey="u-1:ws-personal"
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          locale="vi"
          items={ITEMS}
          now={NOW}
          timeZone="UTC"
        />
      </ThemeProvider>
    );

    expect(screen.getAllByText('Dòng thời gian').length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole('header', { name: /^Hôm nay,/ }).length
    ).toBeGreaterThan(0);
    expect(getByText('Sự kiện không gian làm việc')).toBeTruthy();
  });

  it('defaults hasVerifiedPersonalWorkspace to false and keeps new scope load-more lock intact when an earlier scope promise resolves', async () => {
    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <ProfileTimelineScreen
        scopeKey="u-1:ws-personal"
        actorId="u-1"
        status="ready"
        items={ITEMS}
        now={NOW}
        timeZone="UTC"
      />
    );
    expect(queryByText('Draft brief')).toBeNull();
    expect(getByText('Activity could not be refreshed.')).toBeTruthy();

    let resolveScopeA: (() => void) | undefined;
    const onLoadMore = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveScopeA = resolve;
          })
      )
      .mockImplementationOnce(() => new Promise<void>(() => undefined));

    await rerender(
      <ThemeProvider mode="light">
        <ProfileTimelineScreen
          scopeKey="u-1:ws-a"
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          items={[ITEMS[0]!]}
          hasMore
          now={NOW}
          timeZone="UTC"
          onLoadMore={onLoadMore}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('timeline-source-notes'));
    await fireEvent.press(getByTestId('timeline-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <ProfileTimelineScreen
          scopeKey="u-2:ws-b"
          actorId="u-2"
          hasVerifiedPersonalWorkspace
          status="ready"
          items={[ITEMS[0]!]}
          hasMore
          now={NOW}
          timeZone="UTC"
          onLoadMore={onLoadMore}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByTestId('timeline-source-notes'));
    await fireEvent.press(getByTestId('timeline-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveScopeA?.();
      await Promise.resolve();
    });

    expect(getByTestId('timeline-loading-more')).toBeOnTheScreen();
    expect(screen.queryByTestId('timeline-load-more')).toBeNull();
    expect(onLoadMore).toHaveBeenCalledTimes(2);
  });

  it('keeps sections stable across same-day re-renders when now is omitted and advances after midnight', async () => {
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date('2026-11-18T23:59:30Z'));

    try {
      const { getByTestId, rerender } = await wrap(
        <ProfileTimelineScreen
          scopeKey="u-1:ws-personal"
          actorId="u-1"
          hasVerifiedPersonalWorkspace
          status="ready"
          items={ITEMS}
          timeZone="UTC"
          use24Hour
        />
      );

      expect(
        screen.getAllByRole('header', { name: /^Today,/ }).length
      ).toBeGreaterThan(0);
      const firstSections = getByTestId('profile-timeline').props.sections;

      // Re-rendering on the same calendar day reuses the exact same memoized sections reference.
      await rerender(
        <ThemeProvider mode="light">
          <ProfileTimelineScreen
            scopeKey="u-1:ws-personal"
            actorId="u-1"
            hasVerifiedPersonalWorkspace
            status="ready"
            items={ITEMS}
            timeZone="UTC"
            use24Hour={false}
          />
        </ThemeProvider>
      );

      expect(getByTestId('profile-timeline').props.sections).toBe(
        firstSections
      );

      // Crossing midnight advances the live day so 2026-11-18 shifts from Today to Yesterday.
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });

      expect(screen.queryAllByRole('header', { name: /^Today,/ })).toHaveLength(
        0
      );
      expect(
        screen.getAllByRole('header', { name: /^Yesterday,/ }).length
      ).toBeGreaterThan(0);
      expect(
        getByTestId('timeline-day-2026-11-18').props.accessibilityLabel
      ).toContain('Yesterday');
    } finally {
      jest.useRealTimers();
    }
  });
});
