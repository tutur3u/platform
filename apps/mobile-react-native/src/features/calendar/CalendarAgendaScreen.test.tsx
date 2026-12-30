import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CalendarAgendaScreen } from './CalendarAgendaScreen';
import type { CalendarAgendaDay } from './types';

const days: CalendarAgendaDay[] = [
  {
    dateKey: '2026-12-25',
    dayNumber: '25',
    label: 'Today',
    dateSubtitle: 'Dec 25',
    isToday: true,
    nowTimeLabel: '10:30',
    events: [
      {
        id: 'ev-1',
        title: 'Standup',
        dateLabel: 'Fri, Dec 25',
        timeRangeLabel: '09:00 – 09:30',
        durationLabel: '30m',
        isPast: true,
        tone: 'blue',
      },
      {
        id: 'ev-2',
        title: 'Design review',
        dateLabel: 'Fri, Dec 25',
        timeRangeLabel: '14:00 – 15:00',
        durationLabel: '1h',
        tone: 'purple',
        location: 'Room A',
        description: '  Review Q1 milestones and mobile flows  ',
      },
      {
        id: 'ev-all',
        title: 'Launch Day',
        dateLabel: 'Fri, Dec 25',
        timeRangeLabel: 'All day',
        isAllDay: true,
        tone: 'teal',
      },
    ],
  },
];

describe('CalendarAgendaScreen', () => {
  test('renders days, now indicator, strikethrough on past events, and invokes exact callbacks', async () => {
    const onSelectDay = jest.fn();
    const onOpenEvent = jest.fn();
    const onViewModeChange = jest.fn();
    const onCreateEvent = jest.fn();
    const onLoadMore = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          days={days}
          hasMore
          onViewModeChange={onViewModeChange}
          onSelectDay={onSelectDay}
          onOpenEvent={onOpenEvent}
          onCreateEvent={onCreateEvent}
          onLoadMore={onLoadMore}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Calendar')).toBeOnTheScreen();
    expect(screen.getByTestId('agenda-now-indicator')).toBeOnTheScreen();
    expect(screen.getByLabelText('Now, 10:30')).toBeOnTheScreen();
    expect(screen.getByText('10:30')).toBeOnTheScreen();
    expect(screen.getByText('Design review')).toBeOnTheScreen();

    // Past events render with strikethrough styling and completion check icon (matching Flutter AgendaView).
    const pastTitleStyle = StyleSheet.flatten(
      screen.getByText('Standup').props.style
    );
    expect(pastTitleStyle.textDecorationLine).toBe('line-through');
    expect(
      screen.getByTestId('agenda-event-past-check-ev-1')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('agenda-event-past-check-ev-2')).toBeNull();

    // Timed event renders trimmed description preview with max 2 lines.
    const descNode = screen.getByTestId('agenda-event-description-ev-2');
    expect(descNode).toBeOnTheScreen();
    expect(descNode.props.numberOfLines).toBe(2);
    expect(
      screen.getByText('Review Q1 milestones and mobile flows')
    ).toBeOnTheScreen();

    // Timed event durationLabel appears once (inline), never duplicated in a second badge.
    expect(screen.getByText('14:00 – 15:00 · 1h')).toBeOnTheScreen();
    expect(screen.queryByText('1h')).toBeNull();

    await fireEvent.press(screen.getByTestId('agenda-day-2026-12-25'));
    expect(onSelectDay).toHaveBeenCalledWith('2026-12-25');

    await fireEvent.press(screen.getByTestId('agenda-event-ev-2'));
    expect(onOpenEvent).toHaveBeenCalledWith(days[0]?.events[1]);

    await fireEvent.press(screen.getByText('Day'));
    expect(onViewModeChange).toHaveBeenCalledWith('day');

    await fireEvent.press(screen.getByText('Week'));
    expect(onViewModeChange).toHaveBeenCalledWith('week');

    await fireEvent.press(screen.getByTestId('calendar-agenda-create'));
    expect(onCreateEvent).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('calendar-agenda-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  test('keeps saved agenda events visible while offline and hides create action when canManage is false', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canManage={false}
          days={days}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onCreateEvent={jest.fn()}
          onPressToday={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByLabelText('Bây giờ, 10:30')).toBeOnTheScreen();
    expect(screen.getByText('Design review')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-agenda-create')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          days={[]}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No upcoming events')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="error"
          days={[]}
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
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          offline
          days={[]}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="no-permission"
          offline
          days={days}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onCreateEvent={jest.fn()}
          onPressToday={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Design review')).toBeNull();
    expect(screen.queryByTestId('calendar-agenda-create')).toBeNull();
    expect(screen.queryByTestId('calendar-agenda-today')).toBeNull();
  });

  test('renders standalone Now indicator before the first future day even without todayDateKey, and omits it when all days are past', async () => {
    const futureDays: CalendarAgendaDay[] = [
      {
        dateKey: '2026-12-26',
        dayNumber: '26',
        label: 'Tomorrow',
        dateSubtitle: 'Dec 26',
        isToday: false,
        events: [
          {
            id: 'ev-future',
            title: 'Retrospective',
            dateLabel: 'Sat, Dec 26',
            timeRangeLabel: '10:00 – 11:00',
          },
        ],
      },
    ];

    const pastOnlyDays: CalendarAgendaDay[] = [
      {
        dateKey: '2026-12-23',
        dayNumber: '23',
        label: 'Wednesday',
        dateSubtitle: 'Dec 23',
        isToday: false,
        events: [
          {
            id: 'ev-past',
            title: 'Old Sync',
            dateLabel: 'Wed, Dec 23',
            timeRangeLabel: '09:00 – 10:00',
            isPast: true,
          },
        ],
      },
    ];

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          days={futureDays}
          todayDateKey="2026-12-25"
          nowTimeLabel="14:15"
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('agenda-now-indicator')).toBeOnTheScreen();
    expect(screen.getByText('14:15')).toBeOnTheScreen();

    // When all days are before todayDateKey, standalone Now is omitted.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          days={pastOnlyDays}
          todayDateKey="2026-12-25"
          standaloneNowLabel="14:15"
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('agenda-now-indicator')).toBeNull();

    // When todayDateKey is omitted, standalone Now still appears before the first day with upcoming events.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          days={futureDays}
          nowTimeLabel="14:15"
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('agenda-now-indicator')).toBeOnTheScreen();

    // Past-only days without todayDateKey still omit standalone Now.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarAgendaScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          days={pastOnlyDays}
          nowTimeLabel="14:15"
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('agenda-now-indicator')).toBeNull();
  });
});
