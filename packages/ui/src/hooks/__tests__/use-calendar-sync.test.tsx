import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarSyncProvider, useCalendarSync } from '../use-calendar-sync';

vi.mock('../../components/ui/sonner', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

const createEvent = (
  id: string,
  overrides: Partial<CalendarEvent> = {}
): CalendarEvent => ({
  id,
  title: 'Planning',
  description: '',
  start_at: '2026-06-22T09:00:00.000Z',
  end_at: '2026-06-22T10:00:00.000Z',
  color: 'BLUE',
  ws_id: 'workspace-1',
  ...overrides,
});

function renderCalendarSync({
  externalEvents,
}: {
  externalEvents?: CalendarEvent[];
} = {}) {
  const queryClient = createQueryClient();

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <CalendarSyncProvider externalEvents={externalEvents} wsId="workspace-1">
        {children}
      </CalendarSyncProvider>
    </QueryClientProvider>
  );

  return { ...renderHook(() => useCalendarSync(), { wrapper }), queryClient };
}

function mockCalendarFetch(
  events: CalendarEvent[],
  calendars: Array<{ id: string; is_enabled: boolean }> = []
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);

    if (url.includes('/calendars')) {
      return {
        ok: true,
        json: async () => ({ calendars, grouped: {}, total: calendars.length }),
      } as Response;
    }

    if (url.includes('/calendar/habit-events')) {
      return {
        ok: true,
        json: async () => ({
          completedHabitEventIds: [],
          habitEventIds: [],
        }),
      } as Response;
    }

    if (url.includes('/calendar/events')) {
      return {
        ok: true,
        json: async () => ({
          count: events.length,
          data: events,
        }),
      } as Response;
    }

    throw new Error(`Unexpected fetch ${url}`);
  });
}

function createWeekDates(startIsoDate: string) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${startIsoDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + index);
    return date;
  });
}

function mockCalendarFetchByWeek(
  eventsByWeekStart: Record<string, CalendarEvent[]>
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');

    if (url.pathname.endsWith('/calendars')) {
      return {
        ok: true,
        json: async () => ({ calendars: [], grouped: {}, total: 0 }),
      } as Response;
    }

    if (url.pathname.includes('/calendar/habit-events')) {
      return {
        ok: true,
        json: async () => ({
          completedHabitEventIds: [],
          habitEventIds: [],
        }),
      } as Response;
    }

    if (url.pathname.includes('/calendar/events')) {
      const startAt = url.searchParams.get('start_at');
      const startAtTime = startAt ? new Date(startAt).getTime() : NaN;
      const matchingEvents = Object.entries(eventsByWeekStart).find(
        ([weekStart]) => {
          const expectedStart = new Date(
            `${weekStart}T00:00:00.000Z`
          ).getTime();

          return Math.abs(startAtTime - expectedStart) < 24 * 60 * 60 * 1000;
        }
      )?.[1];

      return {
        ok: true,
        json: async () => ({
          count: matchingEvents?.length ?? 0,
          data: matchingEvents ?? [],
        }),
      } as Response;
    }

    throw new Error(`Unexpected fetch ${url}`);
  });
}

describe('CalendarSyncProvider optimistic visible events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('requests both event APIs at zoned DST boundaries and refetches when the zone changes', async () => {
    const fetchMock = mockCalendarFetch([]);
    vi.stubGlobal('fetch', fetchMock);
    const { result, queryClient } = renderCalendarSync();
    const requestsFor = (path: string) =>
      fetchMock.mock.calls
        .map(([input]) => new URL(String(input), 'http://localhost'))
        .filter((url) => url.pathname.endsWith(path));
    act(() => {
      result.current.setTimezone('America/New_York');
      result.current.setDates([new Date(2026, 2, 8, 18)]);
    });
    await waitFor(() => {
      for (const path of ['/calendar/events', '/calendar/habit-events']) {
        const url = requestsFor(path).at(-1);
        expect(url?.searchParams.get('start_at')).toBe(
          '2026-03-08T05:00:00.000Z'
        );
        expect(url?.searchParams.get('end_at')).toBe(
          '2026-03-09T04:00:00.000Z'
        );
      }
    });
    act(() => result.current.setTimezone('Asia/Tokyo'));
    await waitFor(() => {
      for (const path of ['/calendar/events', '/calendar/habit-events']) {
        const url = requestsFor(path).at(-1);
        expect(url?.searchParams.get('start_at')).toBe(
          '2026-03-07T15:00:00.000Z'
        );
        expect(url?.searchParams.get('end_at')).toBe(
          '2026-03-08T15:00:00.000Z'
        );
      }
    });
    const keys = queryClient
      .getQueryCache()
      .findAll({ queryKey: ['databaseCalendarEvents'] })
      .map((query) => query.queryKey[2]);
    expect(keys).toContain(
      'workspace-1:America/New_York:2026-03-08-2026-03-08'
    );
    expect(keys).toContain('workspace-1:Asia/Tokyo:2026-03-08-2026-03-08');
  });

  it('asks the mounted app which events are habits', async () => {
    const fetchMock = mockCalendarFetch([]);
    vi.stubGlobal('fetch', fetchMock);
    const unregister = registerDefaultAppBaseResolver(
      (path) => `/calendar${path}`
    );
    try {
      const { result } = renderCalendarSync();
      act(() => result.current.setDates([new Date(2026, 2, 8, 18)]));
      await waitFor(() => {
        const paths = fetchMock.mock.calls
          .map(([input]) => String(input).split('?')[0])
          .filter((path) => path?.endsWith('/calendar/habit-events'));
        expect(new Set(paths)).toEqual(
          new Set([
            '/calendar/api/v1/workspaces/workspace-1/calendar/habit-events',
          ])
        );
      });
    } finally {
      unregister();
    }
  });

  it('reports a partial HTTP 200 sync as an error without a success callback', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ok: false,
          partialFailure: true,
          error: 'One calendar failed',
        })
      )
    );
    const { result } = renderCalendarSync({
      externalEvents: [createEvent('saved')],
    });
    const progress = vi.fn();
    await act(async () => {
      await result.current.syncToTuturuuu(progress, { skipCooldown: true });
    });
    expect(result.current.syncStatus.state).toBe('error');
    expect(result.current.error?.message).toBe('One calendar failed');
    expect(progress).not.toHaveBeenCalled();
    expect(result.current.events[0]?.id).toBe('saved');
  });

  it('shows no sync time when nothing was synced', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ ok: true, skipped: true, message: 'Switched off' })
      )
    );
    const { result } = renderCalendarSync({ externalEvents: [] });
    const progress = vi.fn();
    await act(async () => {
      await result.current.syncToTuturuuu(progress, { skipCooldown: true });
    });
    expect(result.current.syncStatus).toEqual({ state: 'idle' });
    expect(result.current.error).toBeNull();
    expect(progress).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        changesMade: false,
        statusMessage: 'Switched off',
      })
    );
  });

  it('keeps last successful events visible while a refetch is pending', async () => {
    const initialEvent = createEvent('event-1');
    let databaseCalls = 0;
    let resolveRefetch:
      | ((response: Pick<Response, 'json' | 'ok'>) => void)
      | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes('/calendar/habit-events')) {
        return {
          ok: true,
          json: async () => ({
            completedHabitEventIds: [],
            habitEventIds: [],
          }),
        } as Response;
      }

      if (url.includes('/calendar/events')) {
        databaseCalls += 1;

        if (databaseCalls === 1) {
          return {
            ok: true,
            json: async () => ({
              count: 1,
              data: [initialEvent],
            }),
          } as Response;
        }

        return new Promise((resolve) => {
          resolveRefetch = resolve;
        });
      }

      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderCalendarSync();

    act(() => {
      result.current.setDates([new Date('2026-06-22T00:00:00.000Z')]);
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id)).toEqual([
        'event-1',
      ]);
    });

    act(() => {
      result.current.refresh();
    });

    await waitFor(() => {
      expect(databaseCalls).toBe(2);
    });
    expect(result.current.events.map((event) => event.id)).toEqual(['event-1']);

    act(() => {
      resolveRefetch?.({
        ok: true,
        json: async () => ({
          count: 1,
          data: [initialEvent],
        }),
      });
    });
  });

  it('keeps last successful events visible and exposes error state on fetch failure', async () => {
    const initialEvent = createEvent('event-1');
    const fetchMock = mockCalendarFetch([initialEvent]);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderCalendarSync();

    act(() => {
      result.current.setDates([new Date('2026-06-22T00:00:00.000Z')]);
    });

    await waitFor(() => {
      expect(result.current.events).toHaveLength(1);
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('/calendar/habit-events')) {
        return {
          ok: true,
          json: async () => ({
            completedHabitEventIds: [],
            habitEventIds: [],
          }),
        } as Response;
      }

      return {
        ok: false,
        json: async () => ({ error: 'Nope' }),
      } as Response;
    });

    act(() => {
      result.current.refresh();
    });

    await waitFor(() => {
      expect(result.current.syncStatus.state).toBe('error');
    });
    expect(result.current.events.map((event) => event.id)).toEqual(['event-1']);
  });

  it('clears a transient event loading warning after the next successful fetch', async () => {
    const initialEvent = createEvent('event-1');
    const fetchMock = mockCalendarFetch([initialEvent]);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderCalendarSync();

    act(() => {
      result.current.setDates([new Date('2026-06-22T00:00:00.000Z')]);
    });

    await waitFor(() => {
      expect(result.current.events).toHaveLength(1);
    });

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('/calendar/habit-events')) {
        return {
          ok: true,
          json: async () => ({
            completedHabitEventIds: [],
            habitEventIds: [],
          }),
        } as Response;
      }

      return {
        ok: false,
        json: async () => ({ error: 'Temporary outage' }),
      } as Response;
    });

    act(() => {
      result.current.refresh();
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toMatchObject({
        message: 'failed_to_load_events',
        state: 'error',
      });
    });

    fetchMock.mockImplementation(mockCalendarFetch([initialEvent]));
    act(() => {
      result.current.refresh();
    });

    await waitFor(() => {
      expect(result.current.syncStatus.state).toBe('idle');
    });
    expect(result.current.error).toBeNull();
  });

  it('shows the active week events when navigating away and back', async () => {
    const currentWeekEvent = createEvent('current-week-event', {
      start_at: '2026-06-22T09:00:00.000Z',
      end_at: '2026-06-22T10:00:00.000Z',
    });
    const nextWeekEvent = createEvent('next-week-event', {
      start_at: '2026-06-29T09:00:00.000Z',
      end_at: '2026-06-29T10:00:00.000Z',
    });
    const fetchMock = mockCalendarFetchByWeek({
      '2026-06-22': [currentWeekEvent],
      '2026-06-29': [nextWeekEvent],
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderCalendarSync();

    act(() => {
      result.current.setDates(createWeekDates('2026-06-22'));
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id)).toEqual([
        'current-week-event',
      ]);
    });

    act(() => {
      result.current.setDates(createWeekDates('2026-06-29'));
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id)).toEqual([
        'next-week-event',
      ]);
    });

    act(() => {
      result.current.setDates(createWeekDates('2026-06-22'));
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id)).toEqual([
        'current-week-event',
      ]);
    });

    act(() => {
      result.current.setDates(createWeekDates('2026-06-29'));
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id)).toEqual([
        'next-week-event',
      ]);
    });
  });

  it('applies optimistic insert, update, and delete deltas immediately', async () => {
    const baseEvent = createEvent('event-1');
    const { result } = renderCalendarSync({ externalEvents: [baseEvent] });

    await waitFor(() => {
      expect(result.current.events).toHaveLength(1);
    });

    act(() => {
      result.current.patchVisibleEvents(
        [
          createEvent('optimistic-1', {
            title: 'Draft',
          }),
        ],
        { status: 'creating' }
      );
    });

    expect(result.current.events.map((event) => event.id)).toContain(
      'optimistic-1'
    );
    expect(
      result.current.events.find((event) => event.id === 'optimistic-1')
        ?._optimisticStatus
    ).toBe('creating');

    act(() => {
      result.current.patchVisibleEvents(
        [
          {
            ...baseEvent,
            title: 'Moved',
          },
        ],
        { status: 'updating' }
      );
    });

    expect(
      result.current.events.find((event) => event.id === 'event-1')
    ).toMatchObject({
      _optimisticStatus: 'updating',
      title: 'Moved',
    });

    act(() => {
      result.current.patchVisibleEvents([], { removeIds: ['event-1'] });
    });

    expect(result.current.events.some((event) => event.id === 'event-1')).toBe(
      false
    );

    act(() => {
      result.current.patchVisibleEvents([baseEvent]);
    });

    expect(
      result.current.events.find((event) => event.id === 'event-1')
    ).toMatchObject({
      title: 'Planning',
    });
  });

  it('reconciles optimistic updates with later server data', async () => {
    let externalEvents = [createEvent('event-1')];
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <CalendarSyncProvider
          externalEvents={externalEvents}
          wsId="workspace-1"
        >
          {children}
        </CalendarSyncProvider>
      </QueryClientProvider>
    );
    const { rerender, result } = renderHook(() => useCalendarSync(), {
      wrapper,
    });

    await waitFor(() => {
      expect(result.current.events).toHaveLength(1);
    });

    act(() => {
      result.current.patchVisibleEvents([
        createEvent('event-1', { title: 'Server-confirmed' }),
      ]);
    });

    expect(
      result.current.events.find((event) => event.id === 'event-1')?.title
    ).toBe('Server-confirmed');

    externalEvents = [createEvent('event-1', { title: 'Server-confirmed' })];
    rerender();

    await waitFor(() => {
      expect(
        result.current.events.find((event) => event.id === 'event-1')
          ?._optimisticStatus
      ).toBeUndefined();
      expect(
        result.current.events.find((event) => event.id === 'event-1')?.title
      ).toBe('Server-confirmed');
    });
  });

  it('keeps identical title and time events as distinct IDs without deleting either', async () => {
    const duplicateA = createEvent('event-a');
    const duplicateB = createEvent('event-b');
    const fetchMock = mockCalendarFetch([duplicateA, duplicateB]);
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderCalendarSync();

    act(() => {
      result.current.setDates([new Date('2026-06-22T00:00:00.000Z')]);
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id).sort()).toEqual([
        'event-a',
        'event-b',
      ]);
    });
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/calendar/events/event-b'),
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('hides events whose workspace calendar is disabled', async () => {
    const visibleEvent = createEvent('visible-event', {
      source_calendar_id: 'calendar-visible',
    });
    const hiddenEvent = createEvent('hidden-event', {
      source_calendar_id: 'calendar-hidden',
    });
    vi.stubGlobal(
      'fetch',
      mockCalendarFetch(
        [visibleEvent, hiddenEvent],
        [
          { id: 'calendar-visible', is_enabled: true },
          { id: 'calendar-hidden', is_enabled: false },
        ]
      )
    );

    const { result } = renderCalendarSync();

    act(() => {
      result.current.setDates([new Date('2026-06-22T00:00:00.000Z')]);
    });

    await waitFor(() => {
      expect(result.current.events.map((event) => event.id)).toEqual([
        'visible-event',
      ]);
    });
  });
});

it('refetches invalidated event ranges even while the local range cache is fresh', async () => {
  const fetchMock = mockCalendarFetch([createEvent('before')]);
  vi.stubGlobal('fetch', fetchMock);
  const { result, queryClient } = renderCalendarSync();
  act(() => result.current.setDates(createWeekDates('2026-06-22')));
  await waitFor(() =>
    expect(result.current.events.map((event) => event.id)).toEqual(['before'])
  );
  fetchMock.mockImplementation(mockCalendarFetch([createEvent('after')]));
  await act(() =>
    queryClient.invalidateQueries({
      queryKey: ['databaseCalendarEvents', 'workspace-1'],
    })
  );
  await waitFor(() =>
    expect(result.current.events.map((event) => event.id)).toEqual(['after'])
  );
});
