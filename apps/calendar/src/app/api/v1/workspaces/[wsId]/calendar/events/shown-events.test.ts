// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeSupabase,
  writesTo,
} from '@/lib/calendar/test-fixtures/fake-supabase';

vi.mock('server-only', () => ({}));

const WS = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';
const OWN = '00000000-0000-4000-8000-0000000000e1';
const SHOWN = '00000000-0000-4000-8000-0000000000e2';
const HIDDEN = '00000000-0000-4000-8000-0000000000e3';
const MISSING = '00000000-0000-4000-8000-0000000000ff';

const mocks = vi.hoisted(() => ({
  db: null as any,
  deleteProviderEvent: vi.fn(),
  updateProviderEvent: vi.fn(),
}));

vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: async () => ({
    sbAdmin: mocks.db.client,
    userId: USER,
    wsId: WS,
  }),
}));
vi.mock(
  '@/lib/calendar/google-color-operations/retained-generation-request-access',
  () => ({ getCalendarRetainedGeneration: async () => null })
);
vi.mock('@/lib/calendar/event-source-colors', () => ({
  hydrateEventSourceColors: async ({ events }: { events: unknown }) => events,
}));
vi.mock('@/lib/calendar/invitations/invited-events-read', () => ({
  readInvitedEventsForPersonalCalendar: async () => [],
}));
vi.mock('@/lib/calendar/provider-writes', () => ({
  createProviderEvent: vi.fn(),
  deleteProviderEvent: mocks.deleteProviderEvent,
  moveProviderEvent: vi.fn(),
  updateProviderEvent: mocks.updateProviderEvent,
}));
vi.mock('@/lib/calendar/recurrence/provider/readonly', () => ({
  providerReadonlyEventResponse: async () => null,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventFromStorage: async (event: unknown) => event,
  decryptEventsFromStorage: async (events: unknown) => events,
  encryptEventForStorage: vi.fn(),
  getWorkspaceKey: async () => null,
}));

import { DELETE, GET as GET_ONE, PUT } from './[eventId]/route';
import { GET } from './route';

const URL_BASE = `https://calendar.test/workspaces/${WS}/calendar/events`;
const one = (eventId: string) => ({
  params: Promise.resolve({ wsId: WS, eventId }),
});

function event(id: string, calendarId: string | null) {
  return {
    id,
    title: id,
    ws_id: WS,
    start_at: '2026-12-20T09:00:00.000Z',
    end_at: '2026-12-20T10:00:00.000Z',
    provider: calendarId ? 'google' : 'tuturuuu',
    external_calendar_id: calendarId,
    external_event_id: calendarId && `provider-${id}`,
    google_calendar_id: calendarId,
    scheduling_metadata: null,
  };
}

function seed(personal: boolean) {
  mocks.db = fakeSupabase({
    workspaces: [{ id: WS, personal }],
    calendar_connections: [
      { ws_id: WS, provider: 'google', calendar_id: 'on', is_enabled: true },
      { ws_id: WS, provider: 'google', calendar_id: 'off', is_enabled: false },
    ],
    workspace_calendar_events: [
      event(OWN, null),
      event(SHOWN, 'on'),
      event(HIDDEN, 'off'),
    ],
  });
}

async function listedIds() {
  const response = await GET(
    new Request(
      `${URL_BASE}?start_at=2026-12-20T00:00:00Z&end_at=2026-12-21T00:00:00Z`
    ),
    { params: Promise.resolve({ wsId: WS }) }
  );
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.count).toBe(body.data.length);
  return body.data.map((row: { id: string }) => row.id);
}

const numbered = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Answers list reads like the database: after the cursor, up to the limit. */
function storeInOrder(rows: ReturnType<typeof event>[]) {
  const { client } = mocks.db;
  const from = client.from;
  client.from = (table: string) => {
    if (table !== 'workspace_calendar_events') return from(table);
    let after = '';
    const query: any = {
      or: (filter: string) => {
        after = /id\.gt\."([^"]+)"/.exec(filter)![1]!;
        return query;
      },
      limit: async (count: number) => ({
        data: rows.filter((row) => row.id > after).slice(0, count),
        error: null,
      }),
    };
    for (const method of ['select', 'eq', 'lt', 'gt', 'order'])
      query[method] = () => query;
    return query;
  };
}

/** Follows the pages to the end and returns the answers. */
async function readPages(pageSize: number) {
  const pages = [];
  let cursor: string | null = null;
  do {
    const url = new URL(URL_BASE);
    url.searchParams.set('start_at', '2026-12-20T00:00:00Z');
    url.searchParams.set('end_at', '2026-12-21T00:00:00Z');
    url.searchParams.set('page_size', String(pageSize));
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await GET(new Request(url), {
      params: Promise.resolve({ wsId: WS }),
    });
    expect(response.status).toBe(200);
    const page = await response.json();
    expect(page.has_more).toBe(page.next_cursor !== null);
    pages.push(page);
    cursor = page.next_cursor;
  } while (cursor && pages.length < 10);
  return pages;
}

const idsOf = (page: { data: { id: string }[] }) =>
  page.data.map((row) => row.id);

describe('pages of the event list', () => {
  beforeEach(() => seed(false));

  it('are filled with shown events and name no other', async () => {
    storeInOrder([
      event(numbered(1), 'off'),
      event(numbered(2), null),
      event(numbered(3), 'off'),
      event(numbered(4), 'on'),
      event(numbered(5), 'off'),
      event(numbered(6), 'off'),
    ]);

    const pages = await readPages(1);

    expect(pages.map(idsOf)).toEqual([[numbered(2)], [numbered(4)]]);
    expect(pages.map((page) => page.count)).toEqual([1, 1]);
    for (const hidden of [1, 3, 5, 6])
      expect(JSON.stringify(pages)).not.toContain(numbered(hidden));
  });

  it('go on past many events that are not shown', async () => {
    storeInOrder([
      event(numbered(1), 'on'),
      ...Array.from({ length: 450 }, (_, n) => event(numbered(n + 2), 'off')),
      event(numbered(452), 'on'),
      event(numbered(453), 'on'),
    ]);

    const pages = await readPages(2);

    expect(pages.map(idsOf)).toEqual([
      [numbered(1), numbered(452)],
      [numbered(453)],
    ]);
  });

  it('are empty and final when nothing is shown', async () => {
    storeInOrder([event(numbered(1), 'off'), event(numbered(2), 'off')]);

    await expect(readPages(1)).resolves.toEqual([
      { data: [], count: 0, has_more: false, next_cursor: null },
    ]);
  });
});

describe('events of connected calendars', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seed(false);
  });

  it('lists what the team has connected and switched on', async () => {
    await expect(listedIds()).resolves.toEqual([OWN, SHOWN]);
  });

  it('lists everything in a personal workspace', async () => {
    seed(true);

    await expect(listedIds()).resolves.toEqual([OWN, SHOWN, HIDDEN]);
  });

  it('opens an event the team shows', async () => {
    const response = await GET_ONE(new Request(URL_BASE), one(SHOWN));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: SHOWN });
  });

  it.each([
    ['GET', GET_ONE],
    ['PUT', PUT],
    ['DELETE', DELETE],
  ])('answers %s of another event like a missing one', async (method, run) => {
    const answer = async (eventId: string) => {
      const response = await run(
        new Request(`${URL_BASE}/${eventId}`, {
          method,
          ...(method === 'PUT' && { body: JSON.stringify({ locked: true }) }),
        }),
        one(eventId)
      );
      return { status: response.status, body: await response.json() };
    };

    const hidden = await answer(HIDDEN);

    expect(hidden.status).toBe(404);
    expect(hidden).toEqual(await answer(MISSING));
    for (const action of ['update', 'delete'] as const)
      expect(
        writesTo(mocks.db.queries, 'workspace_calendar_events', action)
      ).toEqual([]);
    expect(mocks.updateProviderEvent).not.toHaveBeenCalled();
    expect(mocks.deleteProviderEvent).not.toHaveBeenCalled();
  });
});
