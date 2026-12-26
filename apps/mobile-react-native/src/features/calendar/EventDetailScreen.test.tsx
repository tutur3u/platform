import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EventDetailScreen } from './EventDetailScreen';
import type { CalendarEventItem } from './types';

const sampleEvent: CalendarEventItem = {
  id: 'ev-42',
  title: 'Quarterly Planning',
  dateLabel: 'Fri, Dec 25',
  timeRangeLabel: '14:00 – 15:30',
  tone: 'purple',
  location: 'District 1, Ho Chi Minh City',
  description: 'Align roadmap milestones.',
  guests: [
    {
      id: 'g-1',
      name: 'Lan Nguyen',
      email: 'lan@example.test',
      statusLabel: 'Going',
    },
  ],
};

describe('EventDetailScreen', () => {
  test('displays event details, opens location, edits, and confirms delete', async () => {
    const onEdit = jest.fn();
    const onDelete = jest.fn();
    const onOpenLocation = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <EventDetailScreen
          status="ready"
          event={sampleEvent}
          onEdit={onEdit}
          onDelete={onDelete}
          onOpenLocation={onOpenLocation}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Align roadmap milestones.')).toBeOnTheScreen();
    expect(screen.getByText('Lan Nguyen')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('event-detail-location'));
    expect(onOpenLocation).toHaveBeenCalledWith('District 1, Ho Chi Minh City');

    await fireEvent.press(screen.getByTestId('event-detail-edit'));
    expect(onEdit).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('event-detail-delete'));
    expect(screen.getByText('Delete this event?')).toBeOnTheScreen();
    expect(onDelete).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  test('delegates recurring event delete directly without single-event dialog', async () => {
    const onDelete = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <EventDetailScreen
          status="ready"
          event={{ ...sampleEvent, recurrenceSummary: 'Every week on Friday' }}
          onDelete={onDelete}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Every week on Friday')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('event-detail-delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  test('keeps saved event visible while offline and renders empty/error/no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <EventDetailScreen status="ready" offline event={sampleEvent} />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Align roadmap milestones.')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <EventDetailScreen status="ready" event={null} />
      </ThemeProvider>
    );
    expect(screen.getByText('Event not found')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <EventDetailScreen status="error" event={null} onRetry={onRetry} />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <EventDetailScreen status="empty" offline event={null} />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <EventDetailScreen status="no-permission" event={null} />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });

  test('locks recurring event deletion against rapid double taps', async () => {
    let resolveDelete!: () => void;
    const onDelete = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <EventDetailScreen
          status="ready"
          event={{ ...sampleEvent, recurrenceSummary: 'Every week on Friday' }}
          onDelete={onDelete}
        />
      </ThemeProvider>
    );

    const btn = screen.getByTestId('event-detail-delete');
    await fireEvent.press(btn);
    await fireEvent.press(btn);
    expect(onDelete).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });
  });
});
