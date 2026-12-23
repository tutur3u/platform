// @vitest-environment node
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeSupabase,
  type RecordedQuery,
} from '@/lib/calendar/test-fixtures/fake-supabase';
import {
  dailyHabit,
  schedulableTask,
} from '@/lib/calendar/test-fixtures/schedule-rows';

const WS = '00000000-0000-4000-8000-0000000000a1';
const ANN = '00000000-0000-4000-8000-0000000000b1';
const BEN = '00000000-0000-4000-8000-0000000000b2';
const T_ANN = '00000000-0000-4000-8000-0000000000c1';
const T_ANN_2 = '00000000-0000-4000-8000-0000000000c2';
const T_BEN = '00000000-0000-4000-8000-0000000000c3';
const HABIT = '00000000-0000-4000-8000-0000000000d1';
const E_1 = '00000000-0000-4000-8000-0000000000e1';
const E_2 = '00000000-0000-4000-8000-0000000000e2';
const E_3 = '00000000-0000-4000-8000-0000000000e3';
const CRON = 'cron-test-secret';

const mocks = vi.hoisted(() => ({
  db: null as any,
  /** How long a task takes, when it is not one hour. */
  hours: {} as Record<string, number>,
  userId: '',
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => mocks.db.client,
  createClient: async () => mocks.db.client,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    user: { id: mocks.userId },
    supabase: mocks.db.client,
  }),
}));
vi.mock('@/lib/calendar/task-workspace-access', () => ({
  refuseCalendarTaskWorkspace: async () => null,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptField: (value: string) => value,
  encryptEventForStorage: async (_ws: string, event: object) => ({
    ...event,
    is_encrypted: false,
  }),
  getWorkspaceKeyForWrite: async () => null,
}));

/** The tasks each person schedules for themselves. */
const OWN_TASKS: Record<string, string[]> = {
  [ANN]: [T_ANN, T_ANN_2],
  [BEN]: [T_BEN],
};

const TOMORROW = new Date(Date.now() + 86_400_000);
function at(hour: number) {
  const start = new Date(TOMORROW);
  start.setUTCHours(hour, 0, 0, 0);
  return {
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 3_600_000).toISOString(),
  };
}

type Stored = {
  id: string;
  tasks: string[];
  hour: number;
  /** The day of the habit this event stands for. */
  habitDate?: string;
  /** Fields the run already sees when it lists the events. */
  listed?: Record<string, unknown>;
  /** Fields that changed after the run listed the events. */
  since?: Record<string, unknown>;
};

/** One shared workspace of two people, with one daily habit. */
function seed(events: Stored[]) {
  const listed = (event: Stored) => ({
    id: event.id,
    ws_id: WS,
    title: 'stored',
    color: 'BLUE',
    locked: false,
    is_encrypted: false,
    provider: 'tuturuuu',
    external_event_id: null,
    google_event_id: null,
    ...at(event.hour),
    ...event.listed,
  });
  mocks.db = fakeSupabase(
    {
      workspaces: [
        { id: WS, personal: false, creator_id: null, timezone: 'UTC' },
      ],
      workspace_members: [ANN, BEN].map((user_id) => ({
        ws_id: WS,
        user_id,
        type: 'MEMBER',
      })),
      tasks: [T_ANN, T_ANN_2, T_BEN].map((id) => ({
        id,
        name: `task ${id.slice(-2)}`,
        ws_id: WS,
      })),
      workspace_habits: [dailyHabit(HABIT, WS)],
      habit_calendar_events: events
        .filter((event) => event.habitDate)
        .map((event) => ({
          habit_id: HABIT,
          event_id: event.id,
          occurrence_date: event.habitDate,
          workspace_calendar_events: listed(event),
        })),
      task_calendar_events: events.flatMap((event) =>
        event.tasks.map((task_id) => ({
          task_id,
          event_id: event.id,
          workspace_calendar_events: listed(event),
        }))
      ),
      workspace_calendar_events: events.map((event) => ({
        ...listed(event),
        ...event.since,
      })),
    },
    {
      rpc: (fn, args) => {
        if (fn === 'has_workspace_permission') return true;
        if (fn !== 'get_user_tasks_with_relations') return null;
        return (OWN_TASKS[args.p_user_id as string] ?? []).map((id) =>
          schedulableTask(id, mocks.hours[id])
        );
      },
    }
  );
}

function planned(type: 'task' | 'habit', sourceId: string, hour: number) {
  return { type, source_id: sourceId, title: 'planned', ...at(hour) };
}

async function schedule(body: object, headers: Record<string, string> = {}) {
  const { POST } =
    await import('@/app/api/v1/workspaces/[wsId]/calendar/schedule/route');
  return (
    POST as unknown as (
      request: NextRequest,
      context: { params: Promise<{ wsId: string }> }
    ) => Promise<Response>
  )(
    new Request(
      `https://calendar.example.com/api/v1/workspaces/${WS}/calendar/schedule`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...headers },
      }
    ) as unknown as NextRequest,
    { params: Promise.resolve({ wsId: WS }) }
  );
}

function backgroundRun() {
  process.env.CRON_SECRET = CRON;
  return schedule({ windowDays: 30 }, { authorization: `Bearer ${CRON}` });
}

type Row = Record<string, unknown>;
const rows = (table: string): Row[] => mocks.db.tables[table] ?? [];
const stored = (id: string) =>
  rows('workspace_calendar_events').find((row) => row.id === id);
const linksOf = (id: string) =>
  rows('task_calendar_events')
    .filter((row) => row.event_id === id)
    .map((row) => row.task_id);
const eventWrites = () =>
  (mocks.db.queries as RecordedQuery[]).filter(
    (query) =>
      query.table === 'workspace_calendar_events' && query.action !== 'select'
  );

beforeEach(() => {
  mocks.hours = {};
  mocks.userId = ANN;
});
afterEach(() => {
  delete process.env.CRON_SECRET;
});

describe('a run changes only the events of what it plans', () => {
  it.each([
    [
      'a plan from the client',
      {
        previewEvents: [
          planned('task', T_ANN, 9),
          planned('task', T_ANN_2, 10),
        ],
      },
    ],
    ['its own plan', {}],
  ])('keeps the task events of another member with %s', async (_name, body) => {
    seed([
      { id: E_1, tasks: [T_ANN], hour: 7 },
      { id: E_2, tasks: [T_ANN], hour: 20 },
      { id: E_3, tasks: [T_BEN], hour: 13 },
    ]);
    const before = { ...stored(E_3) };
    const response = await schedule(body);

    expect(response.status).toBe(200);
    // The second event of the caller's own task is no longer needed.
    expect((await response.json()).deletedEventIds).toEqual([E_2]);
    expect(stored(E_1)?.title).not.toBe('stored');
    expect(stored(E_2)).toBeUndefined();
    expect(stored(E_3)).toEqual(before);
    expect(linksOf(E_3)).toEqual([T_BEN]);
  });

  it("does not move another member's event that the client names", async () => {
    seed([{ id: E_1, tasks: [T_BEN], hour: 13 }]);
    const before = { ...stored(E_1) };
    const response = await schedule({
      previewEvents: [planned('task', T_ANN, 9), planned('task', T_BEN, 10)],
    });

    expect(response.status).toBe(200);
    expect(stored(E_1)).toEqual(before);
  });

  it('keeps an event that is shared with a task it does not plan', async () => {
    seed([
      { id: E_1, tasks: [T_ANN, T_BEN], hour: 13 },
      { id: E_2, tasks: [T_ANN_2], hour: 14 },
    ]);
    const before = { ...stored(E_1) };
    const response = await schedule({
      previewEvents: [planned('task', T_ANN_2, 10)],
    });

    expect(response.status).toBe(200);
    expect(stored(E_1)).toEqual(before);
    expect(linksOf(E_1)).toEqual([T_ANN, T_BEN]);
  });
});

describe('the background job', () => {
  it('places habits and leaves every task event alone', async () => {
    seed([
      { id: E_1, tasks: [T_ANN], hour: 8 },
      { id: E_2, tasks: [T_BEN], hour: 13 },
    ]);
    const before = [stored(E_1), stored(E_2)].map((row) => ({ ...row }));
    const response = await backgroundRun();

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.summary.habitsScheduled).toBeGreaterThan(0);
    expect(payload.summary.tasksScheduled).toBe(0);
    expect(payload.deletedEventIds).toEqual([]);
    expect([stored(E_1), stored(E_2)]).toEqual(before);
    expect([linksOf(E_1), linksOf(E_2)]).toEqual([[T_ANN], [T_BEN]]);
  });

  it.each(['fails', 'finds no row'])(
    'stops when the workspace read %s',
    async (outcome) => {
      seed([]);
      const { from } = mocks.db.client;
      mocks.db.client.from = (table: string) => {
        const query = from(table);
        if (table === 'workspaces') {
          query.maybeSingle = async () => ({
            data: null,
            error: outcome === 'fails' ? new Error('read failed') : null,
          });
        }
        return query;
      };
      const response = await backgroundRun();

      expect(response.status).toBe(500);
      expect(eventWrites()).toEqual([]);
    }
  );
});

describe('an event that may no longer be changed', () => {
  const plan = {
    previewEvents: [planned('task', T_ANN, 9), planned('task', T_ANN_2, 10)],
  };

  it('is neither moved nor deleted when it is locked during the run', async () => {
    seed([
      { id: E_1, tasks: [T_ANN], hour: 7, since: { locked: true } },
      { id: E_2, tasks: [T_ANN], hour: 20, since: { locked: true } },
      { id: E_3, tasks: [T_ANN_2], hour: 8 },
    ]);
    const before = [stored(E_1), stored(E_2)].map((row) => ({ ...row }));
    const response = await schedule(plan);

    expect(response.status).toBe(200);
    expect((await response.json()).deletedEventIds).toEqual([]);
    expect([stored(E_1), stored(E_2)]).toEqual(before);
    expect([linksOf(E_1), linksOf(E_2)]).toEqual([[T_ANN], [T_ANN]]);
    // The locked event already covers its task, so no second one is added.
    expect(rows('workspace_calendar_events')).toHaveLength(3);
    expect(stored(E_3)?.title).toBe('planned');
  });

  const outlook = { provider: 'microsoft', external_event_id: 'outlook-1' };
  it.each([
    ['in Outlook', { listed: outlook }],
    ['in Google, not synced yet', { listed: { provider: 'google' } }],
    [
      'in Google, stored without a provider',
      { listed: { provider: null, google_event_id: 'google-1' } },
    ],
    ['moved to Outlook during the run', { since: outlook }],
  ])('is left alone when it is %s', async (_name, change) => {
    seed([
      { id: E_1, tasks: [T_ANN], hour: 7, ...change },
      { id: E_2, tasks: [T_ANN], hour: 20, ...change },
      { id: E_3, tasks: [T_ANN_2], hour: 8 },
    ]);
    const before = [stored(E_1), stored(E_2)].map((row) => ({ ...row }));
    const response = await schedule(plan);

    expect(response.status).toBe(200);
    expect([stored(E_1), stored(E_2)]).toEqual(before);
    expect([linksOf(E_1), linksOf(E_2)]).toEqual([[T_ANN], [T_ANN]]);
    expect(rows('workspace_calendar_events')).toHaveLength(3);
    expect(stored(E_3)?.title).toBe('planned');
  });
});

type Payload = {
  deletedEventIds: string[];
  events: Array<{
    id: string;
    type: 'habit' | 'task';
    source_id: string;
    start_at: string;
    end_at: string;
  }>;
  summary: { tasksScheduled: number };
  warnings: string[];
};

describe('events that stay in place', () => {
  const outlook = { provider: 'microsoft', external_event_id: 'outlook-1' };
  const time = (value: string) => new Date(value).getTime();

  it('plans nothing on top of an Outlook meeting', async () => {
    seed([]);
    const free = (await (await schedule({})).json()) as Payload;
    const slot = free.events.find((event) => event.type === 'task');
    if (!slot) throw new Error('the empty calendar got no task');

    // The same run again, now with a meeting in the slot it chose.
    const meeting = { start_at: slot.start_at, end_at: slot.end_at };
    seed([{ id: E_1, tasks: [], hour: 0, listed: { ...outlook, ...meeting } }]);
    const { events, summary } = (await (await schedule({})).json()) as Payload;

    expect(summary.tasksScheduled).toBe(2);
    expect(
      events.filter(
        (event) =>
          time(event.start_at) < time(meeting.end_at) &&
          time(event.end_at) > time(meeting.start_at)
      )
    ).toEqual([]);
  });

  it('does not let all-day Outlook events block the hours', async () => {
    const day = (offset: number) =>
      `${new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
    seed([
      {
        id: E_1,
        tasks: [],
        hour: 0,
        listed: { ...outlook, start_at: day(0), end_at: day(40) },
      },
    ]);
    const { summary } = (await (await schedule({})).json()) as Payload;

    expect(summary.tasksScheduled).toBe(2);
  });

  it.each([
    ['on its day', TOMORROW],
    ['moved to another day', new Date(TOMORROW.getTime() + 86_400_000)],
  ])('counts a habit event in Outlook, %s, for its day', async (_name, day) => {
    const habitDate = TOMORROW.toISOString().slice(0, 10);
    const date = day.toISOString().slice(0, 10);
    const times = {
      start_at: `${date}T13:00:00.000Z`,
      end_at: `${date}T13:30:00.000Z`,
    };
    seed([
      {
        id: E_1,
        tasks: [],
        hour: 0,
        habitDate,
        listed: { ...outlook, ...times },
      },
    ]);
    const { events } = (await (await backgroundRun()).json()) as Payload;

    const days = events
      .filter((event) => event.type === 'habit')
      .map((event) => event.start_at.slice(0, 10));
    expect(days.length).toBeGreaterThan(0);
    expect(days).not.toContain(habitDate);
  });
});

describe('a run after its events went to Outlook', () => {
  /** What the outgoing sync leaves behind: the same events, now in Outlook. */
  function seedSynced(events: Payload['events']) {
    seed(
      events.map((event) => ({
        id: event.id,
        tasks: event.type === 'task' ? [event.source_id] : [],
        hour: 0,
        habitDate:
          event.type === 'habit' ? event.start_at.slice(0, 10) : undefined,
        listed: {
          provider: 'microsoft',
          external_event_id: `outlook-${event.id}`,
          start_at: event.start_at,
          end_at: event.end_at,
        },
      }))
    );
  }

  it.each([
    ['task', 'its own plan'],
    ['habit', 'its own plan'],
    ['task', 'the same plan from the client'],
    ['habit', 'the same plan from the client'],
  ])('adds no second %s event with %s', async (type, plan) => {
    seed([]);
    const first = (await (await schedule({})).json()) as Payload;
    const sent = first.events.filter((event) => event.type === type);
    expect(sent.length).toBeGreaterThan(0);

    seedSynced(first.events);
    const response = await schedule(
      plan === 'its own plan' ? {} : { previewEvents: first.events }
    );

    expect(response.status).toBe(200);
    const second = (await response.json()) as Payload;
    expect(second.events.filter((event) => event.type === type)).toEqual([]);
    const linked = rows(`${type}_calendar_events`);
    expect(linked).toHaveLength(sent.length);
  });
});

describe('a plan and the tasks of the run', () => {
  it('adds no event for a task the run does not plan', async () => {
    seed([{ id: E_1, tasks: [T_BEN], hour: 13 }]);
    const response = await schedule({
      previewEvents: [planned('task', T_ANN, 9), planned('task', T_BEN, 10)],
    });

    expect(response.status).toBe(200);
    const { events } = (await response.json()) as Payload;
    expect(events.map((event) => event.source_id)).toEqual([T_ANN]);
    expect(rows('workspace_calendar_events')).toHaveLength(2);
  });

  it.each([
    ['its own plan', {}],
    [
      'a plan from the client',
      { previewEvents: [planned('task', T_ANN_2, 9)] },
    ],
  ])('keeps the events of a task left out in %s', async (_name, body) => {
    // No day has 60 free hours.
    mocks.hours = { [T_ANN]: 60 };
    seed([
      { id: E_1, tasks: [T_ANN], hour: 13 },
      { id: E_2, tasks: [T_ANN_2], hour: 15 },
      { id: E_3, tasks: [T_ANN_2], hour: 17 },
    ]);
    const before = { ...stored(E_1) };
    const response = await schedule(body);

    expect(response.status).toBe(200);
    const payload = (await response.json()) as Payload;
    expect(payload.deletedEventIds).toEqual([E_3]);
    expect(stored(E_1)).toEqual(before);
    expect(linksOf(E_1)).toEqual([T_ANN]);
    expect(payload.warnings).toEqual([
      'A task did not fit completely, so its events were kept',
    ]);
  });
});

describe('titles stay out of logs and the stored status', () => {
  it.each(['insert', 'update'])('when an %s fails', async (action) => {
    const secret = 'Private title 4711';
    seed([{ id: E_1, tasks: [T_ANN], hour: 7 }]);
    const { from } = mocks.db.client;
    mocks.db.client.from = (table: string) => {
      const query = from(table);
      if (table !== 'workspace_calendar_events') return query;
      const write = query[action];
      query[action] = (values: unknown) => {
        const failed = {
          data: null,
          error: { code: '23514', message: 'refused', details: secret },
        };
        write(values);
        query.single = async () => failed;
        query.then = (resolve: (value: unknown) => unknown) =>
          Promise.resolve(failed).then(resolve);
        return query;
      };
      return query;
    };
    const statuses: unknown[] = [];
    const { rpc } = mocks.db.client;
    mocks.db.client.schema = () => ({
      from,
      rpc: (fn: string, args: Record<string, unknown>) => {
        statuses.push(args);
        return rpc(fn, args);
      },
    });
    const logged = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    );
    const response = await schedule({
      previewEvents: [
        { ...planned('task', T_ANN, 9), title: secret },
        { ...planned('task', T_ANN_2, 10), title: secret },
      ],
    });
    const lines = JSON.stringify(logged.map((spy) => spy.mock.calls));
    vi.restoreAllMocks();

    expect(response.status).toBe(200);
    expect(lines).toContain('refused');
    expect(lines).not.toContain(secret);
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({
      p_status: 'partial',
      p_message: `Failed to ${action === 'insert' ? 'create' : 'update'} an event`,
    });
  });
});
