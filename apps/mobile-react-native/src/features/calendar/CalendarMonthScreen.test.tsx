import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CalendarMonthScreen } from './CalendarMonthScreen';
import type { CalendarEventItem, CalendarMonthDay } from './types';

const events: CalendarEventItem[] = [
  {
    id: 'm-1',
    title: 'Sprint Demo',
    dateLabel: 'Dec 25',
    timeRangeLabel: '14:00 – 15:00',
    durationLabel: '1h',
    tone: 'blue',
  },
  {
    id: 'm-2',
    title: 'Holiday',
    dateLabel: 'Dec 25',
    timeRangeLabel: 'All day',
    isAllDay: true,
    tone: 'teal',
  },
  {
    id: 'm-3',
    title: 'Retro',
    dateLabel: 'Dec 25',
    timeRangeLabel: '16:00 – 16:45',
    isPast: true,
    tone: 'purple',
  },
  {
    id: 'm-4',
    title: 'Dinner',
    dateLabel: 'Dec 25',
    timeRangeLabel: '19:00 – 20:30',
    durationLabel: '1h 30m',
    tone: 'orange',
  },
];

const days: CalendarMonthDay[] = Array.from({ length: 42 }, (_, i) => ({
  dateKey: `2026-12-${String(i + 1).padStart(2, '0')}`,
  dayNumber: String((i % 31) + 1),
  fullDateLabel: `Day ${i + 1}`,
  isInFocusedMonth: i < 31,
  isToday: i === 24,
  isSelected: i === 24,
  events: i === 24 ? events : [],
}));

describe('CalendarMonthScreen', () => {
  test('renders weekday headers, overflow count, selected day events with optional duration, and navigation actions', async () => {
    const onSelectDay = jest.fn();
    const onOpenEvent = jest.fn();
    const onPreviousMonth = jest.fn();
    const onNextMonth = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          monthHeading="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          days={days}
          onPreviousMonth={onPreviousMonth}
          onNextMonth={onNextMonth}
          onSelectDay={onSelectDay}
          onOpenEvent={onOpenEvent}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('+1')).toBeOnTheScreen();
    expect(screen.getByText('Sprint Demo')).toBeOnTheScreen();
    expect(screen.getByText('14:00 – 15:00 · 1h')).toBeOnTheScreen();
    expect(screen.getByText('16:00 – 16:45')).toBeOnTheScreen();

    const pastStyle = StyleSheet.flatten(screen.getByText('Retro').props.style);
    expect(pastStyle.textDecorationLine).toBe('line-through');

    await fireEvent.press(screen.getByTestId('month-day-2026-12-10'));
    expect(onSelectDay).toHaveBeenCalledWith('2026-12-10');

    await fireEvent.press(screen.getByTestId('month-event-m-1'));
    expect(onOpenEvent).toHaveBeenCalledWith(events[0]);

    await fireEvent.press(screen.getByTestId('calendar-month-prev'));
    expect(onPreviousMonth).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('calendar-month-next'));
    expect(onNextMonth).toHaveBeenCalledTimes(1);
  });

  test('follows canManage permission changes and keeps cached month visible offline in VI', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canManage={false}
          monthHeading="Tháng 12, 2026"
          weekdayHeaders={['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']}
          days={days}
          onPreviousMonth={jest.fn()}
          onNextMonth={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByText('Sprint Demo')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-month-create')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canManage
          monthHeading="Tháng 12, 2026"
          weekdayHeaders={['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']}
          days={days}
          onPreviousMonth={jest.fn()}
          onNextMonth={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('calendar-month-create')).toBeOnTheScreen();
  });

  test('renders loading, empty, error, full offline, and no-permission states without leaking header controls', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="loading"
          monthHeading="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          days={[]}
          onPreviousMonth={jest.fn()}
          onNextMonth={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          monthHeading="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          days={[]}
          onPreviousMonth={jest.fn()}
          onNextMonth={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No events')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="error"
          monthHeading="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          days={[]}
          onPreviousMonth={jest.fn()}
          onNextMonth={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarMonthScreen
          scopeKey="acct-1:ws-1"
          status="no-permission"
          offline
          monthHeading="December 2026"
          weekdayHeaders={['M', 'T', 'W', 'T', 'F', 'S', 'S']}
          days={days}
          onPreviousMonth={jest.fn()}
          onNextMonth={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onPressToday={jest.fn()}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('December 2026')).toBeNull();
    expect(screen.queryByText('Sprint Demo')).toBeNull();
    expect(screen.queryByTestId('calendar-month-today')).toBeNull();
    expect(screen.queryByTestId('calendar-month-create')).toBeNull();
  });
});
