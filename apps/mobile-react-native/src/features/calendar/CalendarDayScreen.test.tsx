import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CalendarDayScreen } from './CalendarDayScreen';
import type { CalendarEventItem, CalendarTimedEvent } from './types';

const allDayEvents: CalendarEventItem[] = [
  {
    id: 'ev-all',
    title: 'Company Holiday',
    dateLabel: 'Fri, Dec 25',
    timeRangeLabel: 'All day',
    isAllDay: true,
    tone: 'teal',
  },
];

const timedEvents: CalendarTimedEvent[] = [
  {
    id: 'ev-9',
    title: 'Morning Sync',
    dateLabel: 'Fri, Dec 25',
    timeRangeLabel: '09:00 – 10:00',
    startMinutes: 540,
    endMinutes: 600,
    tone: 'blue',
  },
  {
    id: 'ev-overlap',
    title: 'Design Pairing',
    dateLabel: 'Fri, Dec 25',
    timeRangeLabel: '09:30 – 10:30',
    startMinutes: 570,
    endMinutes: 630,
    tone: 'purple',
  },
];

describe('CalendarDayScreen', () => {
  test('renders positioned timed events, navigates days, and creates at exact hour', async () => {
    const onPreviousDay = jest.fn();
    const onNextDay = jest.fn();
    const onOpenEvent = jest.fn();
    const onCreateAtHour = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="ready"
          dateHeading="Friday, Dec 25"
          allDayEvents={allDayEvents}
          timedEvents={timedEvents}
          currentMinutes={575}
          onPreviousDay={onPreviousDay}
          onNextDay={onNextDay}
          onOpenEvent={onOpenEvent}
          onCreateAtHour={onCreateAtHour}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Company Holiday')).toBeOnTheScreen();
    expect(screen.getByText('Morning Sync')).toBeOnTheScreen();
    expect(screen.getByText('Design Pairing')).toBeOnTheScreen();
    expect(screen.getByTestId('day-now-indicator')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('calendar-prev-day'));
    expect(onPreviousDay).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('calendar-next-day'));
    expect(onNextDay).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('day-event-ev-9'));
    expect(onOpenEvent).toHaveBeenCalledWith(timedEvents[0]);

    await fireEvent.press(screen.getByTestId('day-slot-11'));
    expect(onCreateAtHour).toHaveBeenCalledWith(11);
  });

  test('keeps saved day events visible with offline banner and error banner', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="ready"
          offline
          dateHeading="Friday, Dec 25"
          allDayEvents={allDayEvents}
          timedEvents={timedEvents}
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('You are offline')).toBeOnTheScreen();
    expect(screen.getByText('Morning Sync')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="ready"
          errorBanner="Sync failed"
          dateHeading="Friday, Dec 25"
          allDayEvents={allDayEvents}
          timedEvents={timedEvents}
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Sync failed')).toBeOnTheScreen();
    expect(screen.getByText('Morning Sync')).toBeOnTheScreen();
  });

  test('renders empty, full offline, error, and no-permission states when nothing is saved', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="empty"
          dateHeading="Friday, Dec 25"
          allDayEvents={[]}
          timedEvents={[]}
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No events for this day')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="empty"
          offline
          dateHeading="Friday, Dec 25"
          allDayEvents={[]}
          timedEvents={[]}
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="error"
          dateHeading="Friday, Dec 25"
          allDayEvents={[]}
          timedEvents={[]}
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarDayScreen
          status="no-permission"
          dateHeading="Friday, Dec 25"
          allDayEvents={[]}
          timedEvents={[]}
          onPreviousDay={jest.fn()}
          onNextDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });
});
