import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import {
  computeYearPageStart,
  getWeekStartsForMonth,
  resolveAnchorCalendarDate,
} from './historyPeriodSelector';
import {
  HistoryPeriodSelectorSheet,
  type HistoryPeriodSelectorSheetProps,
} from './HistoryPeriodSelectorSheet';
import { TimeStatsScreen, type TimeStatsScreenProps } from './TimeStatsScreen';
import type { TimeStatsSummary } from './types';

const utcNow =
  (year: number, month: number, day: number, hour = 12, minute = 0) =>
  () =>
    new Date(Date.UTC(year, month - 1, day, hour, minute, 0));

const sampleSummary: TimeStatsSummary = {
  todayLabel: '2h 00m',
  weekLabel: '10h 00m',
  monthLabel: '40h 00m',
  streakLabel: '4 days',
  periodTotalLabel: '10h 00m',
  sessions: [],
};

const wrapSheet = (props: HistoryPeriodSelectorSheetProps) => (
  <ThemeProvider reducedMotion>
    <HistoryPeriodSelectorSheet {...props} />
  </ThemeProvider>
);

const wrapStats = (props: TimeStatsScreenProps) => (
  <ThemeProvider reducedMotion>
    <TimeStatsScreen {...props} />
  </ThemeProvider>
);

describe('HistoryPeriodSelectorSheet', () => {
  test('selects day, week, month, and year choices matching Flutter behavior', async () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const base: HistoryPeriodSelectorSheetProps = {
      scopeKey: 'u-1:ws-1',
      visible: true,
      viewMode: 'day',
      timeZone: 'UTC',
      initialAnchorDate: '2026-12-25',
      firstDayOfWeek: 1,
      canSelectPeriod: true,
      now: utcNow(2026, 12, 25),
      onSelect,
      onClose,
    };

    const { rerender } = await render(wrapSheet(base));

    expect(screen.getByText('Day')).toBeOnTheScreen();
    expect(screen.getByText('December 2026')).toBeOnTheScreen();
    expect(
      screen.getByTestId('history-period-day-2026-12-25').props
        .accessibilityState.selected
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('history-period-day-2026-12-18'));
    expect(onSelect).toHaveBeenCalledWith('2026-12-18');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Week mode (Monday start): lists all 5 weeks intersecting December 2026.
    onSelect.mockClear();
    onClose.mockClear();
    await rerender(wrapSheet({ ...base, viewMode: 'week' }));

    expect(screen.getByText('Week')).toBeOnTheScreen();
    expect(screen.getByText('Nov 30 – Dec 6')).toBeOnTheScreen();
    expect(screen.getByText('Dec 21 – Dec 27')).toBeOnTheScreen();
    expect(screen.getByText('Dec 28 – Jan 3')).toBeOnTheScreen();
    expect(
      screen.getByTestId('history-period-week-current-2026-12-21')
    ).toHaveTextContent('Current');

    await fireEvent.press(screen.getByTestId('history-period-week-2026-12-14'));
    expect(onSelect).toHaveBeenCalledWith('2026-12-14');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Month mode + Year picker grid (12-year page starting at 2020).
    onSelect.mockClear();
    onClose.mockClear();
    await rerender(wrapSheet({ ...base, viewMode: 'month' }));

    expect(screen.getByText('Month')).toBeOnTheScreen();
    expect(screen.getByText('2026')).toBeOnTheScreen();
    await fireEvent.press(
      screen.getByTestId('history-period-month-stepper-label')
    );

    expect(screen.getByText('Year')).toBeOnTheScreen();
    expect(screen.getByText('2020 – 2031')).toBeOnTheScreen();
    await fireEvent.press(
      screen.getByTestId('history-period-year-stepper-next')
    );
    expect(screen.getByText('2032 – 2043')).toBeOnTheScreen();
    await fireEvent.press(
      screen.getByTestId('history-period-year-stepper-prev')
    );
    expect(screen.getByText('2020 – 2031')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('history-period-year-2024'));
    expect(screen.getByText('Month')).toBeOnTheScreen();
    expect(screen.getByText('2024')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('history-period-month-2024-03'));
    expect(onSelect).toHaveBeenCalledWith('2024-03-01');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('respects configurable week start (Sunday, Monday, Saturday, and locale auto-detect)', async () => {
    const base: HistoryPeriodSelectorSheetProps = {
      scopeKey: 'u-1:ws-1',
      visible: true,
      viewMode: 'week',
      timeZone: 'UTC',
      initialAnchorDate: '2026-12-25',
      firstDayOfWeek: 7,
      canSelectPeriod: true,
      now: utcNow(2026, 12, 25),
      onSelect: jest.fn(),
      onClose: jest.fn(),
    };

    const { rerender } = await render(wrapSheet(base));

    // Sunday week start: Dec 20 – Dec 26 contains Dec 25.
    expect(
      screen.getByTestId('history-period-week-2026-12-20')
    ).toBeOnTheScreen();
    expect(screen.getByText('Dec 20 – Dec 26')).toBeOnTheScreen();
    expect(
      screen.getByTestId('history-period-week-current-2026-12-20')
    ).toBeOnTheScreen();

    // Saturday week start: Dec 19 – Dec 25 contains Dec 25.
    await rerender(wrapSheet({ ...base, firstDayOfWeek: 6 }));
    expect(
      screen.getByTestId('history-period-week-2026-12-19')
    ).toBeOnTheScreen();
    expect(screen.getByText('Dec 19 – Dec 25')).toBeOnTheScreen();

    // Locale auto-detection: Vietnamese defaults to Monday week start.
    await rerender(
      wrapSheet({ ...base, firstDayOfWeek: undefined, locale: 'vi' })
    );
    expect(
      screen.getByTestId('history-period-week-2026-12-21')
    ).toBeOnTheScreen();

    expect(getWeekStartsForMonth(2026, 12, 1)[0]?.dateKey).toBe('2026-11-30');
    expect(getWeekStartsForMonth(2026, 12, 7)[0]?.dateKey).toBe('2026-11-29');
    expect(computeYearPageStart(2026)).toBe(2020);
    expect(computeYearPageStart(2029)).toBe(2029);
  });

  test('enforces 2020 lower bound and day-mode now.year + 5 upper bound', async () => {
    const base: HistoryPeriodSelectorSheetProps = {
      scopeKey: 'u-1:ws-1',
      visible: true,
      viewMode: 'day',
      timeZone: 'UTC',
      initialAnchorDate: '2018-05-10',
      firstDayOfWeek: 1,
      canSelectPeriod: true,
      now: utcNow(2025, 6, 15),
      onSelect: jest.fn(),
      onClose: jest.fn(),
    };

    const { rerender } = await render(wrapSheet(base));

    // Pre-2020 anchor clamps to 2020-01-01 and disables previous month button.
    expect(screen.getByText('January 2020')).toBeOnTheScreen();
    expect(
      screen.getByTestId('history-period-day-2020-01-01').props
        .accessibilityState.selected
    ).toBe(true);
    expect(
      screen.getByTestId('history-period-day-stepper-prev').props
        .accessibilityState.disabled
    ).toBe(true);

    // Year picker in day mode disables years beyond now.year + 5 (2030 -> 2031 disabled).
    await fireEvent.press(
      screen.getByTestId('history-period-day-stepper-label')
    );
    expect(
      screen.getByTestId('history-period-year-stepper-prev').props
        .accessibilityState.disabled
    ).toBe(true);
    expect(
      screen.getByTestId('history-period-year-2030').props.accessibilityState
        .disabled
    ).toBe(false);
    expect(
      screen.getByTestId('history-period-year-2031').props.accessibilityState
        .disabled
    ).toBe(true);

    // Future anchor beyond now.year + 5 clamps to 2030-12-31 and disables next month.
    await rerender(wrapSheet({ ...base, initialAnchorDate: '2038-09-20' }));
    expect(screen.getByText('December 2030')).toBeOnTheScreen();
    expect(
      screen.getByTestId('history-period-day-2030-12-31').props
        .accessibilityState.selected
    ).toBe(true);
    expect(
      screen.getByTestId('history-period-day-stepper-next').props
        .accessibilityState.disabled
    ).toBe(true);

    // Month mode disables previous year at 2020.
    await rerender(
      wrapSheet({ ...base, viewMode: 'month', initialAnchorDate: '2020-01-01' })
    );
    expect(
      screen.getByTestId('history-period-month-stepper-prev').props
        .accessibilityState.disabled
    ).toBe(true);

    // Week mode disables previous month at January 2020.
    await rerender(
      wrapSheet({ ...base, viewMode: 'week', initialAnchorDate: '2020-01-10' })
    );
    expect(
      screen.getByTestId('history-period-week-stepper-prev').props
        .accessibilityState.disabled
    ).toBe(true);
  });

  test('renders both English and Vietnamese texts across day, week, month, and year pickers', async () => {
    const vi = getMessages('vi');
    const base: HistoryPeriodSelectorSheetProps = {
      scopeKey: 'u-1:ws-1',
      visible: true,
      viewMode: 'day',
      timeZone: 'Asia/Ho_Chi_Minh',
      initialAnchorDate: '2026-12-25',
      locale: 'vi',
      canSelectPeriod: true,
      now: utcNow(2026, 12, 25),
      onSelect: jest.fn(),
      onClose: jest.fn(),
    };

    const { rerender } = await render(wrapSheet(base));

    expect(screen.getByText(vi.calendarDayView)).toBeOnTheScreen();
    expect(screen.getByText('Tháng 12 2026')).toBeOnTheScreen();
    expect(screen.getByText(vi.timerHeatmapMon)).toBeOnTheScreen();
    expect(screen.getByText(vi.timerHeatmapSun)).toBeOnTheScreen();

    await rerender(wrapSheet({ ...base, viewMode: 'week' }));
    expect(screen.getByText(vi.calendarWeekView)).toBeOnTheScreen();
    expect(screen.getByText('21 Thg 12 – 27 Thg 12')).toBeOnTheScreen();
    expect(screen.getByText(vi.timerHistoryPickerCurrent)).toBeOnTheScreen();

    await rerender(wrapSheet({ ...base, viewMode: 'month' }));
    expect(screen.getByText(vi.calendarMonthView)).toBeOnTheScreen();
    expect(screen.getByText('Thg 12')).toBeOnTheScreen();

    await fireEvent.press(
      screen.getByTestId('history-period-month-stepper-label')
    );
    expect(screen.getByText(vi.timerHistoryPickerYearTitle)).toBeOnTheScreen();
  });

  test('resolves days, current week, and year bounds around midnight in another time zone', async () => {
    // 2026-12-27T23:30:00Z is Sunday Dec 27 in UTC, but Monday Dec 28 06:30 in Asia/Ho_Chi_Minh.
    const midnightClock = utcNow(2026, 12, 27, 23, 30);

    expect(
      resolveAnchorCalendarDate('2026-12-27T23:30:00Z', 'UTC', {
        year: 2026,
        month: 12,
        day: 1,
      })
    ).toEqual({ year: 2026, month: 12, day: 27 });
    expect(
      resolveAnchorCalendarDate('2026-12-27T23:30:00Z', 'Asia/Ho_Chi_Minh', {
        year: 2026,
        month: 12,
        day: 1,
      })
    ).toEqual({ year: 2026, month: 12, day: 28 });

    const base: HistoryPeriodSelectorSheetProps = {
      scopeKey: 'u-1:ws-1',
      visible: true,
      viewMode: 'week',
      timeZone: 'UTC',
      initialAnchorDate: '2026-12-27T23:30:00Z',
      firstDayOfWeek: 1,
      canSelectPeriod: true,
      now: midnightClock,
      onSelect: jest.fn(),
      onClose: jest.fn(),
    };

    const { rerender } = await render(wrapSheet(base));

    // In UTC, Sunday Dec 27 belongs to week Dec 21 – Dec 27.
    expect(
      screen.getByTestId('history-period-week-current-2026-12-21')
    ).toBeOnTheScreen();
    expect(
      screen.queryByTestId('history-period-week-current-2026-12-28')
    ).toBeNull();

    // In Asia/Ho_Chi_Minh, the exact same instant is Monday Dec 28 -> week Dec 28 – Jan 3.
    await rerender(wrapSheet({ ...base, timeZone: 'Asia/Ho_Chi_Minh' }));
    expect(
      screen.getByTestId('history-period-week-current-2026-12-28')
    ).toBeOnTheScreen();
    expect(
      screen.queryByTestId('history-period-week-current-2026-12-21')
    ).toBeNull();

    // New Year midnight boundary: 2026-12-31T20:00:00Z is Jan 1, 2027 in Pacific/Kiritimati (+14),
    // shifting day-mode upper bound from 2031 to 2032.
    await rerender(
      wrapSheet({
        ...base,
        viewMode: 'day',
        timeZone: 'Pacific/Kiritimati',
        initialAnchorDate: '2035-01-01',
        now: utcNow(2026, 12, 31, 20, 0),
      })
    );
    expect(screen.getByText('December 2032')).toBeOnTheScreen();
    expect(
      screen.getByTestId('history-period-day-2032-12-31').props
        .accessibilityState.selected
    ).toBe(true);
  });

  test('defaults canSelectPeriod to false, resets and closes on scopeKey change, and handles all 5 states', async () => {
    const en = getMessages('en');
    const onClose = jest.fn();
    const onRetry = jest.fn();
    const base: HistoryPeriodSelectorSheetProps = {
      scopeKey: 'u-1:ws-1',
      visible: true,
      viewMode: 'month',
      timeZone: 'UTC',
      initialAnchorDate: '2026-12-25',
      now: utcNow(2026, 12, 25),
      onSelect: jest.fn(),
      onClose,
      onRetry,
    };

    // Omitted canSelectPeriod defaults to false -> no-permission with general area title only.
    const { rerender } = await render(wrapSheet(base));
    expect(screen.getByText(en.timerHistory)).toBeOnTheScreen();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeOnTheScreen();
    expect(screen.queryByTestId('history-period-month-picker')).toBeNull();

    await rerender(
      wrapSheet({ ...base, canSelectPeriod: true, status: 'loading' })
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeOnTheScreen();

    await rerender(
      wrapSheet({ ...base, canSelectPeriod: true, status: 'empty' })
    );
    expect(
      screen.getByText(en.timerHistoryNoSessionsForPeriod)
    ).toBeOnTheScreen();

    await rerender(
      wrapSheet({ ...base, canSelectPeriod: true, status: 'error' })
    );
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline while ready shows offline banner while keeping picker usable.
    await rerender(
      wrapSheet({
        ...base,
        canSelectPeriod: true,
        status: 'ready',
        offline: true,
      })
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    await fireEvent.press(
      screen.getByTestId('history-period-month-stepper-label')
    );
    expect(screen.getByTestId('history-period-year-picker')).toBeOnTheScreen();

    // scopeKey change clears year picker state and closes the open sheet.
    await rerender(
      wrapSheet({
        ...base,
        scopeKey: 'u-2:ws-2',
        canSelectPeriod: true,
        status: 'ready',
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('history-period-year-picker')).toBeNull();
    expect(screen.getByTestId('history-period-month-picker')).toBeOnTheScreen();
  });

  test('connects to TimeStatsScreen via props and respects canSelectPeriod and scopeKey', async () => {
    const onSelectPeriodDate = jest.fn();
    const base: TimeStatsScreenProps = {
      scopeKey: 'u-1:ws-1',
      status: 'ready',
      scope: 'personal',
      period: 'week',
      periodHeading: 'Dec 21 – Dec 27, 2026',
      summary: sampleSummary,
      timeZone: 'UTC',
      anchorDate: '2026-12-25',
      firstDayOfWeek: 1,
      now: utcNow(2026, 12, 25),
      onScopeChange: jest.fn(),
      onPeriodChange: jest.fn(),
      onPreviousPeriod: jest.fn(),
      onNextPeriod: jest.fn(),
      onSelectPeriodDate,
    };

    const { rerender } = await render(wrapStats(base));

    // Default canSelectPeriod=false keeps heading non-interactive.
    expect(screen.queryByTestId('time-stats-period-trigger')).toBeNull();

    // Enabling canSelectPeriod exposes trigger and opens HistoryPeriodSelectorSheet.
    await rerender(wrapStats({ ...base, canSelectPeriod: true }));
    await fireEvent.press(screen.getByTestId('time-stats-period-trigger'));
    expect(
      screen.getByTestId('history-period-selector-sheet')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('history-period-week-2026-12-14'));
    expect(onSelectPeriodDate).toHaveBeenCalledWith('2026-12-14');
    expect(screen.queryByTestId('history-period-selector-sheet')).toBeNull();

    // Re-open and verify scopeKey change closes the sheet automatically.
    await fireEvent.press(screen.getByTestId('time-stats-period-trigger'));
    expect(
      screen.getByTestId('history-period-selector-sheet')
    ).toBeOnTheScreen();

    await rerender(
      wrapStats({ ...base, scopeKey: 'u-2:ws-2', canSelectPeriod: true })
    );
    expect(screen.queryByTestId('history-period-selector-sheet')).toBeNull();
  });

  test('stays usable offline while saved statistics are shown', async () => {
    const onSelectPeriodDate = jest.fn();
    await render(
      wrapStats({
        scopeKey: 'u-1:ws-1',
        status: 'error',
        offline: true,
        scope: 'personal',
        period: 'day',
        periodHeading: 'Dec 25, 2026',
        summary: sampleSummary,
        timeZone: 'UTC',
        anchorDate: '2026-12-25',
        firstDayOfWeek: 1,
        canSelectPeriod: true,
        now: utcNow(2026, 12, 25),
        onScopeChange: jest.fn(),
        onPeriodChange: jest.fn(),
        onPreviousPeriod: jest.fn(),
        onNextPeriod: jest.fn(),
        onSelectPeriodDate,
      })
    );

    await fireEvent.press(screen.getByTestId('time-stats-period-trigger'));
    await fireEvent.press(screen.getByLabelText('Dec 18, 2026'));
    expect(onSelectPeriodDate).toHaveBeenCalledWith('2026-12-18');
  });
});
