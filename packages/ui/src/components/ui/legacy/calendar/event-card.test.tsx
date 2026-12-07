// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventCard } from './event-card';

dayjs.extend(utc);
dayjs.extend(timezone);

class ResizeObserverMock {
  disconnect = vi.fn();
  observe = vi.fn();
  unobserve = vi.fn();
}

const calendarMocks = vi.hoisted(() => ({
  hoveredBaseEventId: null as string | null,
  hoveredEventColumn: null as number | null,
  preservePastEventOpacity: true,
  deleteEvent: vi.fn(),
  hideModal: vi.fn(),
  isEventReadOnly: vi.fn(() => true),
  openModal: vi.fn(),
  setHoveredBaseEventId: vi.fn(),
  setHoveredEventColumn: vi.fn(),
  updateEvent: vi.fn(),
}));

vi.mock('@tuturuuu/ui/hooks/use-calendar', () => ({
  useCalendar: () => ({
    affectedEventIds: new Set<string>(),
    deleteEvent: calendarMocks.deleteEvent,
    disableBuiltInEventUi: true,
    hideModal: calendarMocks.hideModal,
    hoveredBaseEventId: calendarMocks.hoveredBaseEventId,
    hoveredEventColumn: calendarMocks.hoveredEventColumn,
    isEventReadOnly: calendarMocks.isEventReadOnly,
    openModal: calendarMocks.openModal,
    preservePastEventOpacity: calendarMocks.preservePastEventOpacity,
    readOnly: false,
    renderEventContextMenu: undefined,
    setHoveredBaseEventId: calendarMocks.setHoveredBaseEventId,
    setHoveredEventColumn: calendarMocks.setHoveredEventColumn,
    updateEvent: calendarMocks.updateEvent,
  }),
}));

vi.mock('./settings/settings-context', () => ({
  useCalendarSettings: () => ({
    settings: {
      appearance: { timeFormat: '24h' },
      timezone: { timezone: 'Asia/Ho_Chi_Minh' },
    },
  }),
}));

function renderEventCard(event: CalendarEvent) {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <div className="calendar-cell" style={{ height: 1920, width: 240 }}>
        <EventCard
          dates={[new Date('2026-06-26T00:00:00.000Z')]}
          event={event}
          wsId="workspace-1"
        />
      </div>
    </QueryClientProvider>
  );
}

afterEach(() => vi.useRealTimers());
describe('EventCard read-only adapter events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-28T00:00:00Z'));
    calendarMocks.hoveredBaseEventId = null;
    calendarMocks.hoveredEventColumn = null;
    calendarMocks.preservePastEventOpacity = true;
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
  });

  it('updates the same mounted card when only provider metadata changes', () => {
    const event: CalendarEvent = {
      id: 'metadata-rerender',
      title: 'Provider event',
      color: 'BLUE',
      start_at: '2026-06-26T08:30:00.000Z',
      end_at: '2026-06-26T09:30:00.000Z',
      scheduling_metadata: {
        google_color: { version: 1, inherited: false, background: '#00ff88' },
      },
    };
    const client = new QueryClient();
    const dates = [new Date('2026-06-26T00:00:00.000Z')];
    const card = (value: CalendarEvent) => (
      <QueryClientProvider client={client}>
        <EventCard dates={dates} event={value} wsId="workspace-1" />
      </QueryClientProvider>
    );
    const view = render(card(event));
    const element = screen.getByTestId('calendar-event-metadata-rerender');
    expect(element.style.backgroundColor).toBe(
      'color-mix(in oklab, var(--green) 18%, var(--background))'
    );
    view.rerender(
      card({
        ...event,
        scheduling_metadata: {
          google_color: { version: 1, inherited: false, background: '#000044' },
        },
      })
    );
    expect(screen.getByTestId('calendar-event-metadata-rerender')).toBe(
      element
    );
    expect(element.style.backgroundColor).toBe(
      'color-mix(in oklab, var(--indigo) 18%, var(--background))'
    );
    expect(element.style.color).toBe('var(--foreground)');
    expect(element.style.opacity).toBe('1');
    view.rerender(card({ ...event, scheduling_metadata: null }));
    expect(element.style.backgroundColor).toBe(
      'color-mix(in oklab, var(--blue) 18%, var(--background))'
    );
  });

  it('keeps pending and past fills opaque, and reveals lower stacks by hiding upper cards', () => {
    calendarMocks.preservePastEventOpacity = false;
    calendarMocks.hoveredBaseEventId = 'base';
    calendarMocks.hoveredEventColumn = 0;
    const base = {
      id: 'stack',
      title: 'Stack',
      color: 'BLUE' as const,
      start_at: '2026-06-26T08:30:00.000Z',
      end_at: '2026-06-26T09:30:00.000Z',
      _column: 1,
      _overlapCount: 2,
      _overlapGroup: ['base', 'stack'],
      _optimisticStatus: 'updating',
      scheduling_metadata: {
        google_color: { version: 1, inherited: false, background: '#00ff88' },
      },
    };
    const rendered = renderEventCard(base);
    const card = screen.getByTestId('calendar-event-stack');
    expect(card.style.opacity).toBe('1');
    expect(card.style.visibility).toBe('hidden');
    expect(card.style.backgroundColor).toBe(
      'color-mix(in oklab, var(--green) 18%, var(--background))'
    );
    expect(card.className).not.toMatch(/opacity-(?:30|50|60|80)/);
    expect(card).not.toHaveClass('line-through');
    rendered.unmount();
    calendarMocks.hoveredBaseEventId = null;
    calendarMocks.hoveredEventColumn = null;
    renderEventCard(base);
    expect(screen.getByTestId('calendar-event-stack').style.visibility).toBe(
      'visible'
    );
    expect(screen.getByTestId('calendar-event-stack').style.opacity).toBe('1');
  });

  it('opens read-only events but hides resize controls', () => {
    const { container } = renderEventCard({
      id: 'event-1',
      title: 'Read only session',
      start_at: '2026-06-26T08:30:00.000Z',
      end_at: '2026-06-26T09:30:00.000Z',
      ws_id: 'workspace-1',
    });

    expect(calendarMocks.isEventReadOnly).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'event-1' })
    );
    expect(container.querySelector('.cursor-s-resize')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /read only session/i }));

    expect(calendarMocks.openModal).toHaveBeenCalledWith('event-1');
    expect(calendarMocks.updateEvent).not.toHaveBeenCalled();
  });
});

it('server-renders a real event card description without document or window', () => {
  const description = 'Budget < 10 & notes\nNext line';
  vi.stubGlobal('document', undefined);
  vi.stubGlobal('window', undefined);
  try {
    const queryClient = new QueryClient();
    const output = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <EventCard
          dates={[new Date('2026-06-26T00:00:00Z')]}
          event={{
            id: 'ssr-description',
            title: 'SSR',
            description,
            start_at: '2026-06-26T08:00:00Z',
            end_at: '2026-06-26T10:00:00Z',
          }}
          wsId="workspace-1"
        />
      </QueryClientProvider>
    );
    expect(output).toContain('Budget &lt; 10 &amp; notes\nNext line');
  } finally {
    vi.unstubAllGlobals();
  }
});
