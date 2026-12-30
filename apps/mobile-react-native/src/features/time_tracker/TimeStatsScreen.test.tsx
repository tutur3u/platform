import React from 'react';
import { StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { lightTheme, ThemeProvider } from '../../ui';
import { TimeStatsScreen } from './TimeStatsScreen';
import type { TimeStatsSummary } from './types';

const summary: TimeStatsSummary = {
  todayLabel: '3h 15m',
  weekLabel: '18h 30m',
  monthLabel: '74h 00m',
  streakLabel: '6 days',
  periodTotalLabel: '18h 30m',
  periodBreakLabel: '1h 15m',
  activeUsersCount: 5,
  totalSessionsCount: 12,
  runningSessionsCount: 2,
  trackedThisYearLabel: 'Tracked 420h this year',
  heatmapDays: [
    { dateKey: '2026-12-23', label: 'Dec 23', level: 0, durationLabel: '0m' },
    { dateKey: '2026-12-24', label: 'Dec 24', level: 2, durationLabel: '3h' },
    { dateKey: '2026-12-25', label: 'Dec 25', level: 4, durationLabel: '6h' },
  ],
  sessions: [
    {
      id: 's-1',
      title: 'API audit',
      categoryName: 'Backend',
      categoryTone: 'purple',
      durationLabel: '2h 00m',
      breakDurationLabel: '15m',
      timeRangeLabel: '09:00 – 11:15',
    },
  ],
};

describe('TimeStatsScreen', () => {
  test('renders break duration labels (not Short break), visible level-0 heatmap cells, category badges, and workspace search', async () => {
    const en = getMessages('en');
    const onScopeChange = jest.fn();
    const onSearchChange = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeStatsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          scope="personal"
          period="week"
          periodHeading="Dec 21 – Dec 27, 2026"
          summary={summary}
          onScopeChange={onScopeChange}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
          onSearchChange={onSearchChange}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('3h 15m')).toBeOnTheScreen();
    expect(screen.getByText('1h 15m')).toBeOnTheScreen();
    expect(screen.getByText(en.timerBreakDuration)).toBeOnTheScreen();
    expect(screen.queryByText(en.timerShortBreak)).toBeNull();
    expect(screen.getByText('Backend')).toBeOnTheScreen();
    expect(screen.getByTestId('time-stats-heatmap')).toBeOnTheScreen();

    const level0Cell = screen.getByTestId('time-stats-heatmap-day-2026-12-23');
    expect(StyleSheet.flatten(level0Cell.props.style).backgroundColor).toBe(
      lightTheme.colors.surfaceSunken
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeStatsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          scope="workspace"
          period="week"
          periodHeading="Dec 21 – Dec 27, 2026"
          summary={summary}
          searchQuery=""
          onScopeChange={onScopeChange}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
          onSearchChange={onSearchChange}
        />
      </ThemeProvider>
    );

    // Workspace KPI grid shows Flutter's 4 workspace metrics and never personal metrics.
    expect(
      within(screen.getByTestId('time-stats-ws-total-sessions')).getByText('12')
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('time-stats-ws-active-users')).getByText('5')
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('time-stats-ws-total-time')).getByText(
        '18h 30m'
      )
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('time-stats-ws-running')).getByText('2')
    ).toBeOnTheScreen();
    expect(screen.queryByText('3h 15m')).toBeNull();
    expect(screen.queryByText('74h 00m')).toBeNull();
    expect(screen.queryByText('6 days')).toBeNull();

    const search = screen.getByPlaceholderText('Search sessions...');
    await fireEvent.changeText(search, 'audit');
    expect(onSearchChange).toHaveBeenCalledWith('audit');

    // Missing workspace numbers render a dash instead of falling back to personal streak/totals.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeStatsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          scope="workspace"
          period="week"
          periodHeading="Dec 21 – Dec 27, 2026"
          summary={{
            ...summary,
            activeUsersCount: null,
            totalSessionsCount: null,
            runningSessionsCount: null,
            periodTotalLabel: null,
          }}
          searchQuery=""
          onScopeChange={onScopeChange}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
          onSearchChange={onSearchChange}
        />
      </ThemeProvider>
    );
    expect(
      within(screen.getByTestId('time-stats-ws-active-users')).getByText('—')
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('time-stats-ws-total-sessions')).getByText('—')
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('time-stats-ws-total-time')).getByText('—')
    ).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('time-stats-ws-running')).getByText('—')
    ).toBeOnTheScreen();
    expect(screen.queryByText('6 days')).toBeNull();
  });

  test('keeps cached statistics visible offline in VI and handles error and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeStatsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          offline
          locale="vi"
          scope="personal"
          period="week"
          periodHeading="21 – 27 Th12"
          summary={summary}
          onScopeChange={jest.fn()}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByText('API audit')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeStatsScreen
          scopeKey="u-1:ws-1"
          status="error"
          scope="personal"
          period="week"
          periodHeading="Dec 21 – Dec 27"
          summary={null}
          onScopeChange={jest.fn()}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeStatsScreen
          scopeKey="u-1:ws-1"
          status="no-permission"
          scope="personal"
          period="week"
          periodHeading="Dec 21 – Dec 27"
          summary={summary}
          onScopeChange={jest.fn()}
          onPeriodChange={jest.fn()}
          onPreviousPeriod={jest.fn()}
          onNextPeriod={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('API audit')).toBeNull();
  });
});
