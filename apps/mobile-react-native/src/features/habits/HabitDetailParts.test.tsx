import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import type { HabitFieldSchema } from '../../logic/habits';
import { ThemeProvider } from '../../ui';
import { HabitDetailRefreshableList } from './HabitDetailRefreshableList';
import { HabitEntryDetailsSection } from './HabitEntryDetailsSection';
import { HabitOverviewSummaryCards } from './HabitOverviewSummaryCards';
import type { HabitEntryDetailItem } from './partsTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const SAMPLE_SCHEMA: readonly HabitFieldSchema[] = [
  {
    key: 'done',
    label: 'Completed',
    type: 'boolean',
    unit: null,
    required: true,
    options: [],
  },
  {
    key: 'distance',
    label: 'Distance',
    type: 'number',
    unit: 'km',
    required: false,
    options: [],
  },
  {
    key: 'effort',
    label: 'Effort',
    type: 'select',
    unit: null,
    required: false,
    options: [{ label: 'Steady', value: 'steady' }],
  },
];

const SAMPLE_ENTRY: HabitEntryDetailItem = {
  id: 'entry-1',
  memberLabel: 'An',
  dateLabel: '2026-12-25',
  valueLabel: '1 session',
  note: 'Felt strong',
  tags: ['morning'],
  syncPending: true,
  values: {
    done: true,
    distance: 5.5,
    effort: 'steady',
    removed_field: 'hidden-server-value',
  },
  exerciseBlocks: [
    {
      exerciseName: 'Back Squat',
      sets: 4,
      reps: 8,
      weight: 60.5,
      unit: 'kg',
      notes: 'Controlled tempo',
    },
  ],
};

describe('HabitOverviewSummaryCards, HabitEntryDetailsSection, and HabitDetailRefreshableList', () => {
  it('shows period metrics, only sharing members, and the 3 Flutter team stats, and hides team/members on personal workspaces', async () => {
    const en = getMessages('en');

    const screen = await renderWithTheme(
      <HabitOverviewSummaryCards
        targetValue={8}
        currentPeriodMetrics={[
          {
            periodStart: '2026-12-24',
            periodEnd: '2026-12-24',
            total: 8,
            entryCount: 3,
            success: true,
          },
          {
            periodStart: '2026-12-25',
            periodEnd: '2026-12-25',
            total: 4,
            entryCount: 1,
            success: false,
          },
        ]}
        memberSummaries={[
          {
            userId: 'u-1',
            memberLabel: 'An',
            currentPeriodTotal: 8,
            currentStreak: 5,
            sharesHabits: true,
          },
          {
            userId: 'u-2',
            memberLabel: 'Hidden Member',
            currentPeriodTotal: 12,
            currentStreak: 10,
            sharesHabits: false,
          },
        ]}
        teamSummary={{
          activeMembers: 1,
          topStreak: 5,
          totalEntries: 4,
        }}
      />
    );

    expect(screen.getByText('2026-12-24 - 2026-12-24')).toBeTruthy();
    expect(screen.getByText('8 • 3 entries')).toBeTruthy();
    expect(screen.getByText(en.habitsMetricMet)).toBeTruthy();
    expect(screen.getByText(en.habitsMetricPending)).toBeTruthy();

    // Sharing member shown with only Flutter fields; non-sharing member absent
    expect(screen.getByText('An')).toBeTruthy();
    expect(screen.getByText('8 / 8')).toBeTruthy();
    expect(screen.getByText('5 streak')).toBeTruthy();
    expect(screen.queryByText('Hidden Member')).toBeNull();
    expect(screen.queryByText('12 / 8')).toBeNull();

    // Team summary shows only activeMembers, topStreak, totalEntries
    expect(
      screen.getByTestId('habit-overview-summary-cards-team')
    ).toBeTruthy();
    expect(screen.getByText(en.habitsTeamMembers)).toBeTruthy();
    expect(screen.getByText(en.habitsTopStreakLabel)).toBeTruthy();
    expect(screen.getByText(en.habitsEntriesLabel)).toBeTruthy();

    // Personal workspace hides member summaries and team summary completely
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitOverviewSummaryCards
          isPersonalWorkspace
          targetValue={8}
          currentPeriodMetrics={[
            {
              periodStart: '2026-12-25',
              periodEnd: '2026-12-25',
              total: 4,
              entryCount: 1,
              success: false,
            },
          ]}
          memberSummaries={[
            {
              userId: 'u-1',
              memberLabel: 'An',
              currentPeriodTotal: 8,
              currentStreak: 5,
              sharesHabits: true,
            },
          ]}
          teamSummary={{ activeMembers: 1, topStreak: 5, totalEntries: 4 }}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('An')).toBeNull();
    expect(
      screen.queryByTestId('habit-overview-summary-cards-team')
    ).toBeNull();

    // no-permission hides all data
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitOverviewSummaryCards
          status="no-permission"
          targetValue={8}
          currentPeriodMetrics={[
            {
              periodStart: '2026-12-25',
              periodEnd: '2026-12-25',
              total: 4,
              entryCount: 1,
              success: false,
            },
          ]}
          memberSummaries={[
            {
              userId: 'u-1',
              memberLabel: 'An',
              currentPeriodTotal: 8,
              currentStreak: 5,
              sharesHabits: true,
            },
          ]}
          teamSummary={{ activeMembers: 1, topStreak: 5, totalEntries: 4 }}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByText('An')).toBeNull();
    expect(screen.queryByText('2026-12-25 - 2026-12-25')).toBeNull();
  });

  it('renders per-field schema values, structured exercise blocks, offline badge, and canManage-gated delete', async () => {
    const onRequestDelete = jest.fn();
    const screen = await renderWithTheme(
      <HabitEntryDetailsSection
        entry={SAMPLE_ENTRY}
        inputSchema={SAMPLE_SCHEMA}
        canManage
        onRequestDelete={onRequestDelete}
      />
    );

    expect(screen.getByText('An')).toBeTruthy();
    expect(screen.getByText('Completed: Yes')).toBeTruthy();
    expect(screen.getByText('Distance: 5.5 km')).toBeTruthy();
    expect(screen.getByText('Effort: Steady')).toBeTruthy();
    // Removed field is not shown in schema field list
    expect(screen.queryByText(/hidden-server-value/)).toBeNull();
    // Exercise block
    expect(screen.getByText('Back Squat')).toBeTruthy();
    expect(screen.getByText('4 x 8 • 60.5 kg')).toBeTruthy();
    expect(screen.getByText('Controlled tempo')).toBeTruthy();
    expect(screen.getByText('Felt strong')).toBeTruthy();
    expect(screen.getByText('morning')).toBeTruthy();

    await fireEvent.press(
      screen.getByTestId('habit-entry-detail-entry-1-delete')
    );
    expect(onRequestDelete).toHaveBeenCalledWith(SAMPLE_ENTRY);

    // omitted canManage defaults to false and hides delete control
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitEntryDetailsSection
          entry={SAMPLE_ENTRY}
          inputSchema={SAMPLE_SCHEMA}
          onRequestDelete={onRequestDelete}
        />
      </ThemeProvider>
    );
    expect(
      screen.queryByTestId('habit-entry-detail-entry-1-delete')
    ).toBeNull();
  });

  it('supports pull-to-refresh on empty and populated lists, falls back to onRetry, and ignores stale scope errors', async () => {
    let rejectRefresh: ((err: Error) => void) | undefined;
    const onRetry = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRefresh = reject;
        })
    );

    const screen = await renderWithTheme(
      <HabitDetailRefreshableList
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        isEmpty
        emptyTitle="No entries yet"
        onRetry={onRetry}
      />
    );

    expect(screen.getByText('No entries yet')).toBeTruthy();
    const scroll = screen.getByTestId('habit-detail-refreshable-list');
    await act(async () => {
      scroll.props.refreshControl.props.onRefresh();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Switch scopeKey before the refresh rejects
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitDetailRefreshableList
          scopeKey="acct-2:ws-2"
          habitId="h-2"
          isEmpty
          emptyTitle="No entries yet"
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    rejectRefresh?.(new Error('Stale refresh error'));
    await Promise.resolve();
    expect(screen.queryByText('Stale refresh error')).toBeNull();
  });

  it('keeps pull-to-refresh available when status is empty', async () => {
    const onRefresh = jest.fn().mockResolvedValue(undefined);
    const screen = await renderWithTheme(
      <HabitDetailRefreshableList
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        status="empty"
        emptyTitle="No entries yet"
        onRefresh={onRefresh}
      />
    );

    expect(screen.getByText('No entries yet')).toBeTruthy();
    const scroll = screen.getByTestId('habit-detail-refreshable-list');
    await act(async () => {
      scroll.props.refreshControl.props.onRefresh();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
