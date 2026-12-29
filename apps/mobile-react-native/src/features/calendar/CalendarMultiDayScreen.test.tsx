import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  CalendarThreeDayScreen,
  CalendarWeekScreen,
  createHorizontalScrollSync,
  MIN_DAY_COLUMN_WIDTH,
} from './CalendarMultiDayScreen';
import { createStandardDayHours } from './scheduleLayout';
import type { CalendarAllDayEntry, CalendarDayColumn } from './types';

function makeSpringForwardHours() {
  const slots = [];
  let offset = 0;
  for (let h = 0; h < 24; h += 1) {
    if (h === 2) continue;
    slots.push({
      key: `dst-sf-${h}`,
      label: `${String(h).padStart(2, '0')}:00`,
      startMinuteOffset: offset,
      durationMinutes: 60,
      isDstTransition: h === 3,
    });
    offset += 60;
  }
  return slots;
}

function makeFallBackHours() {
  const slots = [];
  let offset = 0;
  for (let h = 0; h < 24; h += 1) {
    slots.push({
      key: `dst-fb-${h}`,
      label: `${String(h).padStart(2, '0')}:00`,
      startMinuteOffset: offset,
      durationMinutes: 60,
    });
    offset += 60;
    if (h === 1) {
      slots.push({
        key: 'dst-fb-1-repeat',
        label: '01:00',
        startMinuteOffset: offset,
        durationMinutes: 60,
        isDstTransition: true,
      });
      offset += 60;
    }
  }
  return slots;
}

const sampleDays: CalendarDayColumn[] = [
  {
    dateKey: '2026-03-08',
    weekdayLabel: 'Sun',
    dayNumber: '8',
    fullDateLabel: 'Sunday, Mar 8',
    isToday: true,
    dayDurationMinutes: 1380,
    hours: makeSpringForwardHours(),
    currentMinutes: 510,
    timedEvents: [
      {
        id: 'ev-1',
        title: 'Standup',
        dateLabel: 'Mar 8',
        timeRangeLabel: '09:00 – 10:00',
        durationLabel: '1h',
        startMinutes: 480,
        endMinutes: 540,
        tone: 'blue',
      },
      {
        id: 'ev-2',
        title: 'Design Sync',
        dateLabel: 'Mar 8',
        timeRangeLabel: '09:15 – 10:15',
        durationLabel: '1h',
        startMinutes: 495,
        endMinutes: 555,
        tone: 'purple',
      },
    ],
  },
  {
    dateKey: '2026-03-09',
    weekdayLabel: 'Mon',
    dayNumber: '9',
    fullDateLabel: 'Monday, Mar 9',
    dayDurationMinutes: 1440,
    hours: createStandardDayHours(),
    timedEvents: [
      {
        id: 'ev-mon-9',
        title: 'Monday Standup',
        dateLabel: 'Mar 9',
        timeRangeLabel: '09:00 – 10:00',
        durationLabel: '1h',
        startMinutes: 540,
        endMinutes: 600,
        tone: 'green',
      },
    ],
  },
  {
    dateKey: '2026-03-10',
    weekdayLabel: 'Tue',
    dayNumber: '10',
    fullDateLabel: 'Tuesday, Mar 10',
    dayDurationMinutes: 1440,
    hours: createStandardDayHours(),
    timedEvents: [],
  },
];

const nextRangeDays: CalendarDayColumn[] = [
  {
    dateKey: '2026-03-11',
    weekdayLabel: 'Wed',
    dayNumber: '11',
    fullDateLabel: 'Wednesday, Mar 11',
    dayDurationMinutes: 1440,
    hours: createStandardDayHours(),
    timedEvents: [],
  },
  {
    dateKey: '2026-03-12',
    weekdayLabel: 'Thu',
    dayNumber: '12',
    fullDateLabel: 'Thursday, Mar 12',
    dayDurationMinutes: 1440,
    hours: createStandardDayHours(),
    timedEvents: [],
  },
  {
    dateKey: '2026-03-13',
    weekdayLabel: 'Fri',
    dayNumber: '13',
    fullDateLabel: 'Friday, Mar 13',
    dayDurationMinutes: 1440,
    hours: createStandardDayHours(),
    timedEvents: [],
  },
];

const allDayEntries: CalendarAllDayEntry[] = [
  {
    startDayIndex: 0,
    endDayIndex: 1,
    event: {
      id: 'ad-1',
      title: 'Offsite',
      dateLabel: 'Mar 8 – Mar 9',
      timeRangeLabel: 'All day',
      durationLabel: '2 days',
      isAllDay: true,
      tone: 'teal',
    },
  },
  {
    startDayIndex: 0,
    endDayIndex: 0,
    event: {
      id: 'ad-2',
      title: 'Release Freeze',
      dateLabel: 'Mar 8',
      timeRangeLabel: 'All day',
      durationLabel: 'All day',
      isAllDay: true,
      tone: 'orange',
    },
  },
  {
    startDayIndex: 0,
    endDayIndex: 0,
    event: {
      id: 'ad-3',
      title: 'Extra All-Day Item',
      dateLabel: 'Mar 8',
      timeRangeLabel: 'All day',
      durationLabel: 'All day',
      isAllDay: true,
      tone: 'blue',
    },
  },
];

describe('CalendarMultiDayScreen (3-day and week)', () => {
  test('aligns 23h spring-forward and 24h columns to the shared gutter, lays out overlaps, and toggles all-day row', async () => {
    const onOpenEvent = jest.fn();
    const onSelectDay = jest.fn();
    const onCreateAtSlot = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          rangeHeading="Mar 8 – 10, 2026"
          days={sampleDays}
          allDayEntries={allDayEntries}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={onSelectDay}
          onOpenEvent={onOpenEvent}
          onCreateAtSlot={onCreateAtSlot}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('calendar-all-day-row')).toBeOnTheScreen();
    expect(screen.getByText('Offsite')).toBeOnTheScreen();
    expect(screen.queryByText('Extra All-Day Item')).toBeNull();

    await fireEvent.press(screen.getByTestId('calendar-all-day-toggle'));
    expect(screen.getByText('Extra All-Day Item')).toBeOnTheScreen();

    // Sun Mar 8 (23h) 09:00 event aligns with Mon Mar 9 (24h) 09:00 event and the shared 09:00 gutter label.
    const gutter09Style = StyleSheet.flatten(
      screen.getByTestId('multiday-hour-label-dst-sf-9').props.style
    );
    const ev1Style = StyleSheet.flatten(
      screen.getByTestId('multiday-event-ev-1').props.style
    );
    const ev2Style = StyleSheet.flatten(
      screen.getByTestId('multiday-event-ev-2').props.style
    );
    const mon9Style = StyleSheet.flatten(
      screen.getByTestId('multiday-event-ev-mon-9').props.style
    );
    expect(gutter09Style.top).toBe(540);
    expect(ev1Style.top).toBe(540);
    expect(mon9Style.top).toBe(540);
    expect(ev1Style.width).toBe('50%');
    expect(ev2Style.width).toBe('50%');
    expect(ev1Style.left).not.toBe(ev2Style.left);
    expect(screen.getAllByText('1h').length).toBeGreaterThanOrEqual(2);

    // Sun Mar 8 omits an interactive 02:00 slot and renders a non-interactive DST gap band instead.
    expect(
      screen.queryByTestId('multiday-slot-2026-03-08-dst-sf-2')
    ).toBeNull();
    expect(
      screen.getByTestId('multiday-dst-gap-2026-03-08-h-2')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('multiday-slot-2026-03-08-dst-sf-3')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('multiday-now-2026-03-08')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('multiday-header-2026-03-09'));
    expect(onSelectDay).toHaveBeenCalledWith('2026-03-09');

    await fireEvent.press(screen.getByTestId('multiday-event-ev-1'));
    expect(onOpenEvent).toHaveBeenCalledWith(sampleDays[0]?.timedEvents[0]);

    await fireEvent.press(
      screen.getByTestId('multiday-slot-2026-03-08-dst-sf-3')
    );
    expect(onCreateAtSlot).toHaveBeenCalledWith('2026-03-08', 'dst-sf-3');
  });

  test('aligns 25h fall-back day alongside 24h day and respects canManage=false on cached data', async () => {
    const onCreateAtSlot = jest.fn();
    const fallBackDays: CalendarDayColumn[] = [
      {
        dateKey: '2026-11-01',
        weekdayLabel: 'Sun',
        dayNumber: '1',
        fullDateLabel: 'Sunday, Nov 1',
        dayDurationMinutes: 1500,
        hours: makeFallBackHours(),
        timedEvents: [
          {
            id: 'ev-fb',
            title: 'Night Maintenance',
            dateLabel: 'Nov 1',
            timeRangeLabel: '01:00 – 01:30',
            durationLabel: '30m',
            startMinutes: 120,
            endMinutes: 150,
            tone: 'green',
          },
          {
            id: 'ev-fb-9',
            title: 'Sun 9am',
            dateLabel: 'Nov 1',
            timeRangeLabel: '09:00 – 10:00',
            startMinutes: 600,
            endMinutes: 660,
            tone: 'blue',
          },
        ],
      },
      {
        dateKey: '2026-11-02',
        weekdayLabel: 'Mon',
        dayNumber: '2',
        fullDateLabel: 'Monday, Nov 2',
        dayDurationMinutes: 1440,
        hours: createStandardDayHours(),
        timedEvents: [
          {
            id: 'ev-mon-fb-9',
            title: 'Mon 9am',
            dateLabel: 'Nov 2',
            timeRangeLabel: '09:00 – 10:00',
            startMinutes: 540,
            endMinutes: 600,
            tone: 'purple',
          },
        ],
      },
    ];

    await render(
      <ThemeProvider reducedMotion>
        <CalendarWeekScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canManage={false}
          rangeHeading="1 – 7 Th11, 2026"
          days={fallBackDays}
          allDayEntries={[]}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onCreateAtSlot={onCreateAtSlot}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByText('Night Maintenance')).toBeOnTheScreen();
    expect(
      screen.getByTestId('multiday-slot-2026-11-01-dst-fb-1-repeat')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('multiday-dst-gap-2026-11-02-dst-fb-1-repeat')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-multiday-create')).toBeNull();

    const gutter09Style = StyleSheet.flatten(
      screen.getByTestId('multiday-hour-label-dst-fb-9').props.style
    );
    const sun9Style = StyleSheet.flatten(
      screen.getByTestId('multiday-event-ev-fb-9').props.style
    );
    const mon9Style = StyleSheet.flatten(
      screen.getByTestId('multiday-event-ev-mon-fb-9').props.style
    );
    expect(gutter09Style.top).toBe(600);
    expect(sun9Style.top).toBe(600);
    expect(mon9Style.top).toBe(600);

    await fireEvent.press(
      screen.getByTestId('multiday-slot-2026-11-01-dst-fb-1-repeat')
    );
    expect(onCreateAtSlot).not.toHaveBeenCalled();
  });

  test('keeps 7 week columns at least 112pt wide in horizontal scroll and gives short events a 44pt hit target', async () => {
    const weekDays: CalendarDayColumn[] = Array.from({ length: 7 }, (_, i) => ({
      dateKey: `2026-12-${String(21 + i).padStart(2, '0')}`,
      weekdayLabel:
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i] ?? 'Day',
      dayNumber: String(21 + i),
      fullDateLabel: `Dec ${21 + i}`,
      dayDurationMinutes: 1440,
      hours: createStandardDayHours(),
      timedEvents:
        i === 0
          ? [
              {
                id: 'short-ev',
                title: 'Quick Ping',
                dateLabel: 'Dec 21',
                timeRangeLabel: '09:00 – 09:05',
                startMinutes: 540,
                endMinutes: 545,
                tone: 'blue',
              },
              {
                id: 'next-ev',
                title: 'Follow-up',
                dateLabel: 'Dec 21',
                timeRangeLabel: '09:05 – 09:30',
                startMinutes: 545,
                endMinutes: 570,
                tone: 'teal',
              },
            ]
          : [],
    }));

    const consecutiveAllDay: CalendarAllDayEntry[] = [
      {
        startDayIndex: 0,
        endDayIndex: 0,
        event: {
          id: 'hol-d1',
          title: 'Company Break',
          dateLabel: 'Dec 21',
          timeRangeLabel: 'All day',
          durationLabel: '1 day',
          isAllDay: true,
          tone: 'teal',
        },
      },
      {
        startDayIndex: 1,
        endDayIndex: 1,
        event: {
          id: 'hol-d2',
          title: 'company break',
          dateLabel: 'Dec 22',
          timeRangeLabel: 'All day',
          durationLabel: '1 day',
          isAllDay: true,
          tone: 'teal',
        },
      },
    ];

    const onOpenEvent = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarWeekScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          rangeHeading="Dec 21 – 27, 2026"
          days={weekDays}
          allDayEntries={consecutiveAllDay}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={onOpenEvent}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('calendar-multiday-grid-hscroll')
    ).toBeOnTheScreen();
    for (const day of weekDays) {
      const colStyle = StyleSheet.flatten(
        screen.getByTestId(`multiday-column-${day.dateKey}`).props.style
      );
      expect(colStyle.width).toBeGreaterThanOrEqual(MIN_DAY_COLUMN_WIDTH);
    }

    // Consecutive single-day all-day events merge into one 2-column bar without single-event durationLabel,
    // and tapping the second day column opens that day's event.
    expect(screen.getAllByText('Company Break')).toHaveLength(1);
    const mergedSpan = screen.getByTestId('all-day-span-hol-d1');
    expect(mergedSpan.props.accessibilityLabel).toBe('Company Break, All day');
    const mergedSpanStyle = StyleSheet.flatten(mergedSpan.props.style);
    expect(mergedSpanStyle.width).toBeGreaterThanOrEqual(
      MIN_DAY_COLUMN_WIDTH * 2
    );

    await fireEvent.press(mergedSpan, {
      nativeEvent: { locationX: MIN_DAY_COLUMN_WIDTH + 20 },
    });
    expect(onOpenEvent).toHaveBeenCalledWith(consecutiveAllDay[1]?.event);

    // Adjacent 5-minute event gets vertical hitSlop expanding its touch target to >= 44pt.
    const shortEvent = screen.getByTestId('multiday-event-short-ev');
    const shortStyle = StyleSheet.flatten(shortEvent.props.style);
    const hitSlop = shortEvent.props.hitSlop as { top: number; bottom: number };
    expect(
      shortStyle.height + hitSlop.top + hitSlop.bottom
    ).toBeGreaterThanOrEqual(44);
  });

  test('resets expanded all-day row when scopeKey or visible days range changes', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          rangeHeading="Mar 8 – 10, 2026"
          days={sampleDays}
          allDayEntries={allDayEntries}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('calendar-all-day-toggle'));
    expect(screen.getByText('Extra All-Day Item')).toBeOnTheScreen();

    // Switching workspace/account scope collapses the expanded all-day bar.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          rangeHeading="Mar 8 – 10, 2026"
          days={sampleDays}
          allDayEntries={allDayEntries}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('Extra All-Day Item')).toBeNull();

    // Expanding again and moving to a different date range also collapses the bar.
    await fireEvent.press(screen.getByTestId('calendar-all-day-toggle'));
    expect(screen.getByText('Extra All-Day Item')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          rangeHeading="Mar 11 – 13, 2026"
          days={nextRangeDays}
          allDayEntries={allDayEntries}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('Extra All-Day Item')).toBeNull();
  });

  test('renders loading, empty, error, and no-permission states without leaking header controls', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-1:ws-1"
          status="loading"
          rangeHeading="Mar 8 – 10"
          days={[]}
          allDayEntries={[]}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          rangeHeading="Mar 8 – 10"
          days={[]}
          allDayEntries={[]}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No events')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarThreeDayScreen
          scopeKey="acct-1:ws-1"
          status="error"
          rangeHeading="Mar 8 – 10"
          days={[]}
          allDayEntries={[]}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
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
        <CalendarThreeDayScreen
          scopeKey="acct-1:ws-1"
          status="no-permission"
          offline
          rangeHeading="Mar 8 – 10"
          days={sampleDays}
          allDayEntries={allDayEntries}
          onPreviousRange={jest.fn()}
          onNextRange={jest.fn()}
          onSelectDay={jest.fn()}
          onOpenEvent={jest.fn()}
          onPressToday={jest.fn()}
          onCreateEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Mar 8 – 10')).toBeNull();
    expect(screen.queryByText('Standup')).toBeNull();
    expect(screen.queryByTestId('calendar-multiday-today')).toBeNull();
    expect(screen.queryByTestId('calendar-multiday-create')).toBeNull();
  });

  test('ignores async sibling scroll echoes while another horizontal lane owns the drag', () => {
    const syncer = createHorizontalScrollSync();
    const scrollLane = jest.fn();

    syncer.beginDrag('header');
    expect(syncer.sync('header', 120, scrollLane)).toBe(true);
    expect(scrollLane).toHaveBeenCalledTimes(2);
    expect(scrollLane).toHaveBeenCalledWith('allDay', 120);
    expect(scrollLane).toHaveBeenCalledWith('grid', 120);

    // Async echo from grid (either matching or lagging x) must not ping-pong back.
    scrollLane.mockClear();
    expect(syncer.sync('grid', 120, scrollLane)).toBe(false);
    expect(syncer.sync('allDay', 84, scrollLane)).toBe(false);
    expect(scrollLane).not.toHaveBeenCalled();

    // Switching drag owner to grid resumes syncing to header and allDay.
    syncer.beginDrag('grid');
    expect(syncer.sync('grid', 200, scrollLane)).toBe(true);
    expect(scrollLane).toHaveBeenCalledWith('header', 200);
    expect(scrollLane).toHaveBeenCalledWith('allDay', 200);
  });
});
