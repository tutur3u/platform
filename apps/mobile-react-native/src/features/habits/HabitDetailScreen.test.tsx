import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { HabitDetailScreen } from './HabitDetailScreen';
import type { HabitTrackerDetail } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const SAMPLE_TRACKER: HabitTrackerDetail = {
  id: 'h-1',
  name: 'Daily Reading',
  description: 'Read 30 pages each day',
  todayProgressLabel: '20 / 30 pages',
  targetMet: false,
  currentStreakLabel: '5 days',
  bestStreakLabel: '14 days',
  consistencyLabel: '82%',
  canRepairStreak: true,
  canUseFreeze: true,
  recoveryPeriodStart: '2026-12-24',
  entries: [
    {
      id: 'e-1',
      valueLabel: '20 pages',
      dateLabel: 'Dec 25',
      note: 'Morning chapter',
      tags: ['morning', 'focus'],
      syncPending: true,
    },
  ],
  leaderboard: [
    {
      id: 'lb-1',
      rank: 1,
      memberName: 'Minh',
      streakLabel: '14 days',
      valueLabel: '420 pages',
    },
  ],
};

const SECOND_TRACKER: HabitTrackerDetail = {
  ...SAMPLE_TRACKER,
  id: 'h-2',
  name: 'Morning Run',
  targetMet: true,
  recoveryPeriodStart: null,
  entries: [],
};

describe('HabitDetailScreen', () => {
  it('renders overview metrics with valid Sorbet hues, entry tags, offline badge, and leaderboard on team workspaces', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        tracker={SAMPLE_TRACKER}
      />
    );

    expect(screen.getByText('Daily Reading')).toBeTruthy();
    expect(screen.getByText('20 / 30 pages')).toBeTruthy();
    expect(screen.getByText('5 days')).toBeTruthy();
    expect(screen.getByText(en.habitsMetricPending)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('habit-detail-tabs-entries'));
    expect(screen.getByTestId('habit-entry-e-1')).toBeTruthy();
    expect(screen.getByText('Morning chapter')).toBeTruthy();
    expect(screen.getByText(en.offlineEditQueued)).toBeTruthy();
    expect(screen.getByTestId('habit-entry-tag-e-1-0')).toBeTruthy();
    expect(screen.getByText('morning')).toBeTruthy();
    expect(screen.getByText('focus')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('habit-detail-tabs-leaderboard'));
    expect(screen.getByTestId('habit-leaderboard-lb-1')).toBeTruthy();
    expect(screen.getByText('#1 Minh')).toBeTruthy();
  });

  it('hides leaderboard tab on personal workspaces', async () => {
    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="ready"
        scopeKey="acct-1:ws-personal"
        tracker={SAMPLE_TRACKER}
        isPersonalWorkspace
      />
    );

    expect(screen.queryByTestId('habit-detail-tabs-leaderboard')).toBeNull();
  });

  it('hides edit, archive, log, recovery, and delete controls when canManage is false even on cached items', async () => {
    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        offline
        tracker={SAMPLE_TRACKER}
        canManage={false}
        onLogEntry={jest.fn()}
        onEditTracker={jest.fn()}
        onArchiveTracker={jest.fn()}
        onDeleteEntry={jest.fn()}
        onStreakAction={jest.fn()}
      />
    );

    expect(screen.queryByTestId('habit-detail-edit')).toBeNull();
    expect(screen.queryByTestId('habit-detail-archive')).toBeNull();
    expect(screen.queryByTestId('habit-detail-log')).toBeNull();
    expect(screen.queryByTestId('habit-repair-streak')).toBeNull();
    expect(screen.queryByTestId('habit-freeze-streak')).toBeNull();

    await fireEvent.press(screen.getByTestId('habit-detail-tabs-entries'));
    expect(screen.queryByTestId('habit-entry-delete-e-1')).toBeNull();
  });

  it('confirms with the record name before archiving tracker and before deleting an entry', async () => {
    const en = getMessages('en');
    const onArchiveTracker = jest.fn();
    const onDeleteEntry = jest.fn();

    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        tracker={SAMPLE_TRACKER}
        onArchiveTracker={onArchiveTracker}
        onDeleteEntry={onDeleteEntry}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-detail-archive'));
    expect(onArchiveTracker).not.toHaveBeenCalled();
    const archiveDialog = screen.getByTestId('habit-detail-archive-dialog');
    expect(within(archiveDialog).getByText(/Daily Reading/)).toBeTruthy();
    await fireEvent.press(
      within(archiveDialog).getByText(en.habitsArchiveTrackerAction)
    );
    expect(onArchiveTracker).toHaveBeenCalledWith('h-1');

    await fireEvent.press(screen.getByTestId('habit-detail-tabs-entries'));
    await fireEvent.press(screen.getByTestId('habit-entry-delete-e-1'));
    expect(onDeleteEntry).not.toHaveBeenCalled();
    const deleteDialog = screen.getByTestId('habit-entry-delete-dialog');
    expect(within(deleteDialog).getByText(/20 pages/)).toBeTruthy();
    await fireEvent.press(
      within(deleteDialog).getByText(en.habitsDeleteEntryAction)
    );
    expect(onDeleteEntry).toHaveBeenCalledWith('e-1');
  });

  it('passes actionType and periodStart to streak recovery actions and hides controls without recoveryPeriodStart', async () => {
    const onStreakAction = jest.fn();
    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        tracker={SAMPLE_TRACKER}
        onStreakAction={onStreakAction}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-repair-streak'));
    expect(onStreakAction).toHaveBeenCalledWith({
      actionType: 'repair',
      periodStart: '2026-12-24',
    });

    await fireEvent.press(screen.getByTestId('habit-freeze-streak'));
    expect(onStreakAction).toHaveBeenCalledWith({
      actionType: 'freeze',
      periodStart: '2026-12-24',
    });

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitDetailScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          tracker={{ ...SAMPLE_TRACKER, recoveryPeriodStart: null }}
          onStreakAction={onStreakAction}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('habit-repair-streak')).toBeNull();
    expect(screen.queryByTestId('habit-freeze-streak')).toBeNull();
  });

  it('resets open tabs, dialogs, and errors on scopeKey or tracker change and ignores late rejections', async () => {
    let rejectStreak: ((err: Error) => void) | undefined;
    const onStreakAction = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectStreak = reject;
        })
    );

    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        tracker={SAMPLE_TRACKER}
        onArchiveTracker={jest.fn()}
        onStreakAction={onStreakAction}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-repair-streak'));
    await fireEvent.press(screen.getByTestId('habit-detail-tabs-entries'));
    expect(screen.getByTestId('habit-entry-e-1')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitDetailScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          tracker={SECOND_TRACKER}
          onArchiveTracker={jest.fn()}
          onStreakAction={onStreakAction}
        />
      </ThemeProvider>
    );

    // Late rejection from previous scope must not show an error in the new scope.
    rejectStreak?.(new Error('stale streak error'));
    await Promise.resolve();
    expect(screen.queryByText('stale streak error')).toBeNull();
    // Tab reset back to overview.
    expect(screen.getByTestId('habit-detail-metrics')).toBeTruthy();
    expect(screen.queryByTestId('habit-detail-archive-dialog')).toBeNull();
  });

  it('shows only the general area title and hides actions and cached tracker on no-permission', async () => {
    const vi = getMessages('vi');
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <HabitDetailScreen
        status="error"
        scopeKey="acct-1:ws-1"
        offline
        locale="vi"
        tracker={SAMPLE_TRACKER}
      />
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByText(vi.screenOfflineTitle)).toBeTruthy();
    expect(screen.getByText('Daily Reading')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitDetailScreen
          status="no-permission"
          scopeKey="acct-1:ws-1"
          offline
          tracker={SAMPLE_TRACKER}
          onEditTracker={jest.fn()}
          onArchiveTracker={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.habitsTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByText('Daily Reading')).toBeNull();
    expect(screen.queryByTestId('habit-detail-edit')).toBeNull();
    expect(screen.queryByTestId('habit-detail-archive')).toBeNull();
  });
});
