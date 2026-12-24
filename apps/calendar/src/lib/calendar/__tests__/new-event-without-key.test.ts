// @vitest-environment node
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  encryptWorkspaceKey,
  generateWorkspaceKey,
} from '@tuturuuu/utils/encryption';
import { v7 } from 'uuid';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  fakeSupabase,
  type RecordedQuery,
} from '@/lib/calendar/test-fixtures/fake-supabase';
import { dailyHabit } from '@/lib/calendar/test-fixtures/schedule-rows';

vi.mock('server-only', () => ({}));

const WS = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';
const TASK = '00000000-0000-4000-8000-0000000000c1';
const HABIT = '00000000-0000-4000-8000-0000000000d1';
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const CONNECTION = '00000000-0000-4000-8000-0000000000f1';
const MASTER_KEY = 'synthetic-master-key';

// The encryption module is the real one. Every setting that marks a runtime as
// production is absent, so a refusal cannot come from one.
const mocks = vi.hoisted(() => ({
  db: null as any,
  keyRow: vi.fn(),
  provider: vi.fn(),
  source: vi.fn(),
  outbound: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    ...mocks.db.client,
    from: (table: string) => {
      if (table !== 'workspace_encryption_keys')
        return mocks.db.client.from(table);
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: mocks.keyRow,
        insert: async () => ({ error: new Error('no key is created here') }),
      };
      return query;
    },
  }),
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
vi.mock('@/lib/calendar/source-resolver', () => ({
  resolveCalendarSource: mocks.source,
}));
vi.mock('@/lib/calendar/sync-preferences', () => ({
  getCalendarSyncPreferences: async () => ({ settingsAvailable: false }),
  resolveOutboundSyncSource: mocks.outbound,
}));
vi.mock('@/lib/calendar/provider-writes', () => ({
  createProviderEvent: mocks.provider,
}));
vi.mock('@tuturuuu/utils/coordination', () => ({
  coordinationKey: (id: string) => id,
  coordinate: async ({ action }: { action: string }) =>
    action === 'acquire'
      ? { outcome: 'acquired', fresh: true, completed: false }
      : { outcome: action === 'complete' ? 'completed' : 'released' },
}));

import { POST } from '@/app/api/v1/workspaces/[wsId]/calendar/events/route';
import { createSeries } from '@/lib/calendar/recurrence/service';
import { createEventsFromPreview } from '@/lib/calendar/schedule-apply';
import { scheduleHabit } from '@/lib/calendar/habit-scheduler';
import { scheduleWorkspace } from '@/lib/calendar/unified-scheduler';
import { encryptEventForStorage } from '@/lib/workspace-encryption';

const native = { provider: 'tuturuuu', workspaceCalendarId: null };
const google = {
  provider: 'google',
  connectionId: CONNECTION,
  externalCalendarId: 'primary',
  accountEmail: 'organizer@example.com',
  accessToken: 'synthetic-token',
  workspaceCalendarId: null,
};
const TOMORROW = new Date(Date.now() + 86_400_000);
const at = (hour: number) => {
  const start = new Date(TOMORROW);
  start.setUTCHours(hour, 0, 0, 0);
  return {
    start_at: start.toISOString(),
    end_at: new Date(start.getTime() + 3_600_000).toISOString(),
  };
};

const create = (extra: object = {}) =>
  POST(
    new Request(
      `https://calendar.test/api/v1/workspaces/${WS}/calendar/events`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Salary review', ...at(9), ...extra }),
      }
    ),
    { params: Promise.resolve({ wsId: WS }) }
  );

const eventWrites = () =>
  (mocks.db.queries as RecordedQuery[]).filter(
    (query) =>
      query.table === 'workspace_calendar_events' && query.action !== 'select'
  );

const habit = () =>
  dailyHabit(HABIT, WS) as unknown as Parameters<typeof scheduleHabit>[2];

let seriesActions: string[];

// Deriving a key from a master key takes seconds on a busy machine. It is kept
// after the first time, so no single test has to pay for it.
beforeAll(async () => {
  for (const masterKey of [MASTER_KEY, 'another-master-key'])
    await encryptWorkspaceKey(generateWorkspaceKey(), masterKey);
}, 60_000);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('ENCRYPTION_MASTER_KEY', MASTER_KEY);
  vi.stubEnv('CALENDAR_GOOGLE_COLOR_OPERATIONS_ENABLED', 'false');
  for (const name of [
    'NODE_ENV',
    'ENCRYPTION_REQUIRED',
    'TUTURUUU_REQUIRE_SECRETS',
  ])
    vi.stubEnv(name, undefined);
  for (const level of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
  mocks.source.mockResolvedValue(native);
  mocks.outbound.mockResolvedValue(null);
  mocks.provider.mockResolvedValue({
    provider: 'google',
    externalCalendarId: 'primary',
    externalEventId: 'provider-event',
  });
  seriesActions = [];
  const stored = {
    id: EVENT,
    ws_id: WS,
    title: 'stored',
    locked: false,
    ...at(12),
  };
  mocks.db = fakeSupabase(
    {
      workspaces: [
        { id: WS, personal: false, creator_id: null, timezone: 'UTC' },
      ],
      workspace_habits: [dailyHabit(HABIT, WS)],
      habit_calendar_events: [
        {
          habit_id: HABIT,
          event_id: EVENT,
          occurrence_date: stored.start_at.slice(0, 10),
          workspace_calendar_events: stored,
        },
      ],
      workspace_calendar_events: [stored],
    },
    {
      rpc: (name, args) => {
        if (name === 'calendar_series_operation')
          seriesActions.push(String(args.p_action));
        return null;
      },
    }
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  [
    'cannot be looked up',
    async () => ({ data: null, error: new Error('lookup unavailable') }),
  ],
  [
    'does not open with this master key',
    async () => ({
      data: {
        encrypted_key: await encryptWorkspaceKey(
          generateWorkspaceKey(),
          'another-master-key'
        ),
      },
      error: null,
    }),
  ],
])('a workspace key that %s', (_name, keyRow) => {
  beforeEach(() => {
    mocks.keyRow.mockImplementation(keyRow);
  });

  it.each([
    ['this calendar', native, null],
    ['this calendar with a copy in Google', native, google],
    ['Google', google, null],
  ])('refuses a new event in %s', async (_target, source, outbound) => {
    mocks.source.mockResolvedValue(source);
    mocks.outbound.mockResolvedValue(outbound);
    const response = await create();
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'E2EE_KEY_UNAVAILABLE',
    });
    expect(eventWrites()).toEqual([]);
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it('refuses a new meeting before it is reserved or sent', async () => {
    mocks.source.mockResolvedValue(google);
    const response = await create({
      requestId: v7(),
      source: { provider: 'google', connectionId: CONNECTION },
      invitation: {
        guests: [{ email: 'guest@example.com', optional: true }],
        timeZone: 'UTC',
      },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'E2EE_KEY_UNAVAILABLE',
    });
    expect(eventWrites()).toEqual([]);
    expect(mocks.provider).not.toHaveBeenCalled();
  });

  it('refuses a new repeating event', async () => {
    await expect(
      createSeries(mocks.db.client as TypedSupabaseClient, WS, {
        requestId: '00000000-0000-4000-8000-000000009821',
        rule: {
          version: 1,
          frequency: 'daily',
          interval: 1,
          timeZone: 'UTC',
          end: { type: 'count', count: 5 },
        },
        anchor: {
          startLocal: '2026-10-05T09:00:00',
          endLocal: '2026-10-05T10:00:00',
          allDay: false,
        },
        event: { title: 'Salary review', description: '', color: 'BLUE' },
      } as Parameters<typeof createSeries>[2])
    ).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(seriesActions).toEqual(['receipt']);
  });

  it('applies no plan', async () => {
    await expect(
      createEventsFromPreview(
        mocks.db.client,
        WS,
        [{ type: 'task', source_id: TASK, title: 'task', ...at(9) }] as never,
        30,
        {
          habitIds: new Set([HABIT]),
          taskIds: new Set([TASK]),
          shortTaskIds: new Set(),
        } as never
      )
    ).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(eventWrites()).toEqual([]);
  });

  it('schedules no habit', async () => {
    await expect(
      scheduleHabit(mocks.db.client, WS, habit())
    ).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(eventWrites()).toEqual([]);
  });

  it.each([true, false])(
    'keeps the planned events when a run cannot replace them (force: %s)',
    async (forceReschedule) => {
      await expect(
        scheduleWorkspace(mocks.db.client, WS, { forceReschedule })
      ).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
      expect(eventWrites()).toEqual([]);
      expect(mocks.db.tables.workspace_calendar_events).toHaveLength(1);
    }
  );

  it('refuses even where a setting says encryption is not required', async () => {
    vi.stubEnv('ENCRYPTION_REQUIRED', '0');
    expect((await create()).status).toBe(400);
    await expect(
      scheduleWorkspace(mocks.db.client, WS, { forceReschedule: true })
    ).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    await expect(
      encryptEventForStorage(WS, { title: 'Salary review' })
    ).rejects.toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' });
    expect(eventWrites()).toEqual([]);
  });
});

describe('a usable answer about the key', () => {
  it('stores a new event encrypted', async () => {
    mocks.keyRow.mockResolvedValue({
      data: {
        encrypted_key: await encryptWorkspaceKey(
          generateWorkspaceKey(),
          MASTER_KEY
        ),
      },
      error: null,
    });
    const response = await create();
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ title: 'Salary review' });
    const [write] = eventWrites();
    expect(write?.values).toMatchObject({ is_encrypted: true });
    expect(JSON.stringify(write?.values)).not.toContain('Salary review');
  });

  it('stores readable text only for a workspace without a key', async () => {
    mocks.keyRow.mockResolvedValue({ data: null, error: null });
    expect((await create()).status).toBe(201);
    expect(eventWrites()[0]?.values).toMatchObject({
      title: 'Salary review',
      is_encrypted: false,
    });
    await scheduleWorkspace(mocks.db.client, WS, { forceReschedule: true });
    expect(eventWrites().some((query) => query.action === 'delete')).toBe(true);
  });

  it.each([
    ['uses the key that another request added', true],
    ['refuses when the second look fails', false],
  ])('after a first key could not be added: %s', async (_name, added) => {
    const encrypted_key = await encryptWorkspaceKey(
      generateWorkspaceKey(),
      MASTER_KEY
    );
    mocks.keyRow
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValue(
        added
          ? { data: { encrypted_key }, error: null }
          : { data: null, error: new Error('lookup unavailable') }
      );
    const stored = encryptEventForStorage(WS, { title: 'Salary review' });
    if (added) {
      expect(await stored).toMatchObject({ is_encrypted: true });
      expect((await stored).title).not.toContain('Salary review');
    } else
      await expect(stored).rejects.toMatchObject({
        code: 'ENCRYPTION_UNAVAILABLE',
      });
  });
});
