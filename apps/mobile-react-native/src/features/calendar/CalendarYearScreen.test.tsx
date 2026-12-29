import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  buildCalendarYearMonths,
  CalendarYearScreen,
} from './CalendarYearScreen';

describe('CalendarYearScreen and buildCalendarYearMonths', () => {
  test('builds all 12 months including leap year Feb 29 and 6-week months with configurable week start', () => {
    const leapMonths = buildCalendarYearMonths({
      year: 2024,
      firstDayOfWeek: 1,
      locale: 'en',
      todayDateKey: '2024-02-29',
      eventTonesByDateKey: { '2024-02-29': ['blue', 'green', 'orange'] },
    });

    expect(leapMonths).toHaveLength(12);
    const feb = leapMonths[1]!;
    expect(feb.weekdayLabels).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S']);
    const feb29 = feb.cells.find((c) => c?.dateKey === '2024-02-29');
    expect(feb29?.isToday).toBe(true);
    // Caps year-view day dots to 2, matching Flutter year_view.dart.
    expect(feb29?.eventTones).toEqual(['blue', 'green']);

    // May 2026 starts on Friday; with Sunday start (0), spans 6 rows (42 cells).
    const months2026 = buildCalendarYearMonths({
      year: 2026,
      firstDayOfWeek: 0,
      locale: 'en',
    });
    expect(months2026[4]!.cells).toHaveLength(42);
    expect(
      months2026[0]!.cells.find((c) => c?.dateKey === '2026-01-15')
        ?.fullDateLabel
    ).toBe('January 15, 2026');

    // Vietnamese fullDateLabel uses day-month order.
    const viMonths2026 = buildCalendarYearMonths({
      year: 2026,
      firstDayOfWeek: 1,
      locale: 'vi',
    });
    expect(
      viMonths2026[0]!.cells.find((c) => c?.dateKey === '2026-01-15')
        ?.fullDateLabel
    ).toBe('15 Tháng 1, 2026');
  });

  test('navigates years, selects days, toggles canManage, and isolates no-permission', async () => {
    const months = buildCalendarYearMonths({
      year: 2026,
      firstDayOfWeek: 0,
      locale: 'en',
      todayDateKey: '2026-05-15',
      eventTonesByDateKey: { '2026-05-15': ['teal'] },
    });
    const onPreviousYear = jest.fn();
    const onNextYear = jest.fn();
    const onSelectDay = jest.fn();
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarYearScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          year={2026}
          months={months}
          canManage
          onPreviousYear={onPreviousYear}
          onNextYear={onNextYear}
          onSelectDay={onSelectDay}
          onPressToday={jest.fn()}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('January')).toBeOnTheScreen();
    expect(screen.getByText('December')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('year-day-2026-05-15'));
    expect(onSelectDay).toHaveBeenCalledWith('2026-05-15');

    await fireEvent.press(screen.getByTestId('calendar-year-prev'));
    expect(onPreviousYear).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('calendar-year-next'));
    expect(onNextYear).toHaveBeenCalledTimes(1);

    // Offline keeps saved year visible under offline banner.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarYearScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          canManage={false}
          year={2026}
          months={months}
          onPreviousYear={onPreviousYear}
          onNextYear={onNextYear}
          onSelectDay={onSelectDay}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-year-create')).toBeNull();

    // Loading / error states.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarYearScreen
          scopeKey="acct-1:ws-1"
          status="error"
          year={2026}
          months={[]}
          onPreviousYear={onPreviousYear}
          onNextYear={onNextYear}
          onSelectDay={onSelectDay}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // no-permission hides year subtitle, months, and header actions.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarYearScreen
          scopeKey="acct-1:ws-1"
          status="no-permission"
          year={2026}
          months={months}
          onPreviousYear={onPreviousYear}
          onNextYear={onNextYear}
          onSelectDay={onSelectDay}
          onPressToday={jest.fn()}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('2026')).toBeNull();
    expect(screen.queryByText('January')).toBeNull();
    expect(screen.queryByTestId('calendar-year-today')).toBeNull();
    expect(screen.queryByTestId('calendar-year-create')).toBeNull();
  });
});
