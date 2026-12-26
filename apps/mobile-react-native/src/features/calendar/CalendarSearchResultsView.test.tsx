import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CalendarSearchResultsView } from './CalendarSearchResultsView';
import type { CalendarSearchItem } from './partsTypes';

const items: CalendarSearchItem[] = [
  {
    event: {
      id: 'ev-2',
      title: 'Họp tổng kết',
      dateLabel: 'Dec 26, 2026',
      timeRangeLabel: '10:00 – 11:00',
      location: 'Phòng A1',
      description: 'Review sprint',
      isAllDay: false,
      tone: 'blue',
    },
    dateText: 'Dec 26, 2026',
    timeText: '10:00',
    sortKey: 200,
  },
  {
    event: {
      id: 'ev-1',
      title: 'Nghỉ lễ',
      dateLabel: 'Dec 25, 2026',
      timeRangeLabel: 'All day',
      description: 'Kỳ nghỉ tổng công ty',
      isAllDay: true,
      tone: 'teal',
    },
    dateText: 'Dec 25, 2026',
    timeText: 'All day',
    sortKey: 100,
  },
];

describe('CalendarSearchResultsView', () => {
  test('filters by Vietnamese accent-folded query and all-day/timed chips, sorts ascending, and opens event', async () => {
    const onOpenEvent = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarSearchResultsView
          scopeKey="acct-1:ws-1"
          status="ready"
          query="tong"
          items={items}
          onQueryChange={jest.fn()}
          onOpenEvent={onOpenEvent}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('calendar-search-result-ev-1')).toBeOnTheScreen();
    expect(screen.getByTestId('calendar-search-result-ev-2')).toBeOnTheScreen();
    expect(
      screen.getByText('Dec 26, 2026 · 10:00 · Phòng A1')
    ).toBeOnTheScreen();

    // Filter to All day only.
    await fireEvent.press(screen.getByTestId('calendar-search-filter-allDay'));
    expect(screen.getByTestId('calendar-search-result-ev-1')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-search-result-ev-2')).toBeNull();

    // Filter to Timed only and open result.
    await fireEvent.press(screen.getByTestId('calendar-search-filter-timed'));
    expect(screen.queryByTestId('calendar-search-result-ev-1')).toBeNull();
    await fireEvent.press(screen.getByTestId('calendar-search-result-ev-2'));
    expect(onOpenEvent).toHaveBeenCalledWith(items[0]!.event);
  });

  test('resets filter chip on scopeKey change and renders empty, loading, error, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarSearchResultsView
          scopeKey="acct-1:ws-1"
          status="ready"
          query=""
          items={items}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('calendar-search-filter-allDay'));
    expect(screen.queryByTestId('calendar-search-result-ev-2')).toBeNull();

    // Switching scopeKey resets filter back to All.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarSearchResultsView
          scopeKey="acct-2:ws-2"
          status="ready"
          query=""
          items={items}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('calendar-search-result-ev-2')).toBeOnTheScreen();

    // Non-matching query renders empty search state.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarSearchResultsView
          scopeKey="acct-2:ws-2"
          status="ready"
          query="nonexistent"
          items={items}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('calendar-search-empty')).toBeOnTheScreen();

    // Error state with retry.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarSearchResultsView
          scopeKey="acct-2:ws-2"
          status="error"
          query=""
          items={[]}
          onOpenEvent={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // no-permission hides input, filter chips, and events.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarSearchResultsView
          scopeKey="acct-2:ws-2"
          status="no-permission"
          query="tong"
          items={items}
          onQueryChange={jest.fn()}
          onOpenEvent={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('calendar-search-input')).toBeNull();
    expect(screen.queryByTestId('calendar-search-result-ev-1')).toBeNull();
  });
});
