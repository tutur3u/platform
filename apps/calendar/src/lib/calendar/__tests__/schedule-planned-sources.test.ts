// @vitest-environment node
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeSupabase,
  type RecordedQuery,
} from '@/lib/calendar/test-fixtures/fake-supabase';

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

const mocks = vi.hoisted(() => ({ db: null as any, userId: '' }));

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
  getWorkspaceKey: async () => null,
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
      workspace_habits: [
        {
          id: HABIT,
          ws_id: WS,
          name: 'habit',
          color: 'BLUE',
          calendar_hours: 'personal_hours',
          priority: 'normal',
          duration_minutes: 30,
          is_splittable: false,
          frequency: 'daily',
          recurrence_interval: 1,
          start_date: new Date().toISOString().slice(0, 10),
          is_active: true,
          auto_schedule: true,
          is_visible_in_calendar: true,
          deleted_at: null,
        },
      ],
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
        return (OWN_TASKS[args.p_user_id as string] ?? []).map((task_id) => ({
          task_id,
          task_name: 'task',
          sched_auto_schedule: true,
          sched_total_duration: 1,
          sched_is_splittable: false,
          sched_calendar_hours: 'work_hours',
        }));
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
    expect(stored(E_3)?.title).toBe('planned');
  });
});
