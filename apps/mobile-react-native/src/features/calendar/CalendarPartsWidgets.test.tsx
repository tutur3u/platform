import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  CalendarLongEventCard,
  computeAllDayProgress,
} from './CalendarLongEventCard';
import { CalendarMonthCountCell } from './CalendarMonthCountCell';
import {
  buildMonthStripMonthGrid,
  buildMonthStripWeekDays,
  CalendarMonthStrip,
} from './CalendarMonthStrip';

describe('CalendarLongEventCard', () => {
  test('computes inclusive day progress from exclusive end date and renders progress bar and past check', async () => {
    const progress = computeAllDayProgress(
      { year: 2026, month: 12, day: 20 },
      { year: 2026, month: 12, day: 25 },
      { year: 2026, month: 12, day: 22 }
    );
    expect(progress).toEqual({ currentDay: 3, totalDays: 5 });

    const onPress = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <CalendarLongEventCard
          event={{
            id: 'long-1',
            title: 'Company Offsite',
            dateLabel: 'Dec 22, 2026',
            timeRangeLabel: 'All day',
            isAllDay: true,
            isPast: true,
            tone: 'teal',
            allDayProgress: progress,
            workingLocationKind: 'office',
          }}
          onPress={onPress}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('All day · Day 3 of 5')).toBeOnTheScreen();
    expect(
      screen.getByTestId('calendar-long-event-progress-long-1')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('calendar-long-event-past-check-long-1')
    ).toBeOnTheScreen();

    const titleStyle = StyleSheet.flatten(
      screen.getByText('Company Offsite').props.style
    );
    expect(titleStyle.textDecorationLine).toBe('line-through');

    await fireEvent.press(screen.getByTestId('calendar-long-event-long-1'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('omits progress bar for single-day all-day events and formats VI progress', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarLongEventCard
          event={{
            id: 'single-1',
            title: 'Public Holiday',
            dateLabel: 'Dec 25, 2026',
            timeRangeLabel: 'All day',
            isAllDay: true,
            allDayProgress: { currentDay: 1, totalDays: 1 },
          }}
          onPress={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('All day')).toBeOnTheScreen();
    expect(
      screen.queryByTestId('calendar-long-event-progress-single-1')
    ).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarLongEventCard
          locale="vi"
          event={{
            id: 'multi-vi',
            title: 'Hội thảo',
            dateLabel: '25/12/2026',
            timeRangeLabel: 'Cả ngày',
            isAllDay: true,
            allDayProgress: { currentDay: 2, totalDays: 4 },
          }}
          onPress={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Cả ngày · Ngày 2 / 4')).toBeOnTheScreen();
  });
});

describe('CalendarMonthCountCell', () => {
  test('renders singular/plural event counts in EN and VI and overflow badge', async () => {
    const onSelectDay = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarMonthCountCell
          day={{
            dateKey: '2026-12-25',
            dayNumber: '25',
            fullDateLabel: 'December 25, 2026',
            isInFocusedMonth: true,
            isToday: true,
            events: [
              {
                id: '1',
                title: 'A',
                dateLabel: '',
                timeRangeLabel: '',
                tone: 'blue',
              },
            ],
          }}
          onSelectDay={onSelectDay}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('1 event')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('month-count-day-2026-12-25'));
    expect(onSelectDay).toHaveBeenCalledWith('2026-12-25');

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarMonthCountCell
          locale="vi"
          day={{
            dateKey: '2026-12-25',
            dayNumber: '25',
            fullDateLabel: '25 Tháng 12, 2026',
            isInFocusedMonth: true,
            events: [
              {
                id: '1',
                title: 'A',
                dateLabel: '',
                timeRangeLabel: '',
                tone: 'blue',
              },
              {
                id: '2',
                title: 'B',
                dateLabel: '',
                timeRangeLabel: '',
                tone: 'green',
              },
              {
                id: '3',
                title: 'C',
                dateLabel: '',
                timeRangeLabel: '',
                tone: 'orange',
              },
              {
                id: '4',
                title: 'D',
                dateLabel: '',
                timeRangeLabel: '',
                tone: 'purple',
              },
            ],
          }}
          onSelectDay={onSelectDay}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('+1')).toBeOnTheScreen();
    expect(screen.getByText('4 sự kiện')).toBeOnTheScreen();
  });
});

describe('CalendarMonthStrip', () => {
  test('starts collapsed, toggles to expanded month grid, resets on scopeKey change, and selects dates', async () => {
    const weekDays = buildMonthStripWeekDays({
      anchorDay: { year: 2026, month: 12, day: 25 },
      firstDayOfWeek: 1,
      todayDateKey: '2026-12-25',
      selectedDateKey: '2026-12-25',
      eventDateKeys: new Set(['2026-12-25']),
    });
    const monthDays = buildMonthStripMonthGrid({
      year: 2026,
      month: 12,
      firstDayOfWeek: 1,
      todayDateKey: '2026-12-25',
      selectedDateKey: '2026-12-25',
      eventDateKeys: new Set(['2026-12-25']),
    });

    const onSelectDate = jest.fn();
    const onPrevious = jest.fn();
    const onNext = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarMonthStrip
          scopeKey="acct-1:ws-1"
          monthLabel="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          weekDays={weekDays}
          monthDays={monthDays}
          onSelectDate={onSelectDate}
          onPrevious={onPrevious}
          onNext={onNext}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('calendar-month-strip-week-row')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-month-strip-month-grid')).toBeNull();
    expect(screen.getByTestId('month-strip-dot-2026-12-25')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('calendar-month-strip-toggle'));
    expect(
      screen.getByTestId('calendar-month-strip-month-grid')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('month-strip-day-2026-12-10'));
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-10');

    await fireEvent.press(screen.getByTestId('calendar-month-strip-prev'));
    await fireEvent.press(screen.getByTestId('calendar-month-strip-next'));
    expect(onPrevious).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);

    // Changing scopeKey collapses the strip back to its default state.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarMonthStrip
          scopeKey="acct-2:ws-2"
          monthLabel="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          weekDays={weekDays}
          monthDays={monthDays}
          onSelectDate={onSelectDate}
          onPrevious={onPrevious}
          onNext={onNext}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('calendar-month-strip-week-row')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-month-strip-month-grid')).toBeNull();
  });
});
