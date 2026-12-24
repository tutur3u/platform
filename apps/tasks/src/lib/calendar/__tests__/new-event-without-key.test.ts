// @vitest-environment node
import {
  decryptField,
  encryptWorkspaceKey,
  generateWorkspaceKey,
} from '@tuturuuu/utils/encryption';
import { NextRequest } from 'next/server';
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
  createFakeSchedulerStore,
  type FakeSchedulerStore,
} from './fake-scheduler-store';

vi.mock('server-only', () => ({}));

const WS = '00000000-0000-4000-8000-0000000000a1';
const HABIT = '00000000-0000-4000-8000-0000000000d1';
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const MASTER_KEY = 'synthetic-master-key';

// The encryption module is the real one. The runtime settings are absent.
const mocks = vi.hoisted(() => ({
  keyRow: vi.fn(),
  store: null as any,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      if (table !== 'workspace_encryption_keys')
        return mocks.store.client.from(table);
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
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: {},
    user: { id: 'user-1' },
  }),
}));
vi.mock('@/lib/habits/access', () => ({
  habitsNotFoundResponse: () => new Response(null, { status: 404 }),
  isHabitsEnabled: async () => true,
}));

import { POST } from '@/app/api/v1/workspaces/[wsId]/habits/[habitId]/schedule/route';
import {
  encryptEventForStorage,
  encryptGoogleSyncEvents,
} from '@/lib/workspace-encryption';
import { scheduleHabit } from '../habit-scheduler';
import { scheduleWorkspace } from '../unified-scheduler';

const habit = () => ({
  id: HABIT,
  ws_id: WS,
  name: 'Salary review',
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
});

let habitRow: ReturnType<typeof habit>;

const schedule = (body?: object) =>
  POST(
    new NextRequest(
      `https://tasks.test/api/v1/workspaces/${WS}/habits/${HABIT}/schedule`,
      { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) }
    ),
    { params: Promise.resolve({ wsId: WS, habitId: HABIT }) }
  );

const store = () => mocks.store as FakeSchedulerStore;
const eventWrites = () =>
  store().log.filter(
    (entry) =>
      entry.table === 'workspace_calendar_events' && entry.action !== 'select'
  );
const inserted = () =>
  eventWrites()
    .filter((entry) => entry.action === 'insert')
    .flatMap((entry) => entry.rows);

const wrappedWith = async (
  masterKey: string,
  key = generateWorkspaceKey()
) => ({
  data: { encrypted_key: await encryptWorkspaceKey(key, masterKey) },
  error: null,
});

// Deriving a key from a master key takes seconds on a busy machine. It is kept
// after the first time, so no single test has to pay for it.
beforeAll(async () => {
  for (const masterKey of [MASTER_KEY, 'another-master-key'])
    await encryptWorkspaceKey(generateWorkspaceKey(), masterKey);
}, 60_000);

beforeEach(() => {
  vi.resetAllMocks();
  const start = new Date(Date.now() + 86_400_000);
  start.setUTCHours(12, 0, 0, 0);
  habitRow = habit();
  mocks.store = createFakeSchedulerStore({
    workspaces: [{ id: WS, personal: false, timezone: 'UTC' }],
    habits: [habitRow],
    habitLinks: [
      {
        habit_id: HABIT,
        event_id: EVENT,
        occurrence_date: start.toISOString().slice(0, 10),
      },
    ],
    events: [
      {
        id: EVENT,
        ws_id: WS,
        title: 'planned',
        locked: false,
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 1_800_000).toISOString(),
      },
    ],
  });
  vi.stubEnv('ENCRYPTION_MASTER_KEY', MASTER_KEY);
  for (const name of [
    'NODE_ENV',
    'ENCRYPTION_REQUIRED',
    'TUTURUUU_REQUIRE_SECRETS',
  ])
    vi.stubEnv(name, undefined);
  for (const level of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  [
    'cannot be looked up',
    MASTER_KEY,
    async () => ({ data: null, error: new Error('lookup unavailable') }),
  ],
  [
    'does not open with this master key',
    MASTER_KEY,
    () => wrappedWith('another-master-key'),
  ],
  ['has no master key here', undefined, () => wrappedWith(MASTER_KEY)],
])('a workspace key that %s', (_name, masterKey, keyRow) => {
  beforeEach(() => {
    vi.stubEnv('ENCRYPTION_MASTER_KEY', masterKey);
    mocks.keyRow.mockImplementation(keyRow);
  });

  it.each([undefined, { reschedule: true }])(
    'keeps the planned events of a habit (body: %j)',
    async (body) => {
      const response = await schedule(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 'E2EE_KEY_UNAVAILABLE',
      });
      expect(eventWrites()).toEqual([]);
      expect(store().events()).toHaveLength(1);
    }
  );

  it.each([undefined, '0'])(
    'schedules nothing (encryption setting: %s)',
    async (setting) => {
      vi.stubEnv('ENCRYPTION_REQUIRED', setting);
      const { client } = store();
      for (const run of [
        () => scheduleHabit(client, WS, habit() as never),
        () => scheduleWorkspace(client, WS, { forceReschedule: true }),
      ])
        await expect(run()).rejects.toMatchObject({
          code: 'ENCRYPTION_UNAVAILABLE',
        });
      expect(eventWrites()).toEqual([]);
    }
  );

  it('refuses event text without a key from the caller', async () => {
    for (const stored of [
      () => encryptEventForStorage(WS, { title: 'Salary review' }),
      () =>
        encryptGoogleSyncEvents(WS, [
          { google_event_id: 'google-event', title: 'Salary review' },
        ]),
    ])
      await expect(stored()).rejects.toMatchObject({
        code: 'ENCRYPTION_UNAVAILABLE',
      });
  });
});

describe('a usable answer about the key', () => {
  it('stores the events of a habit encrypted', async () => {
    const row = await wrappedWith(MASTER_KEY);
    mocks.keyRow.mockResolvedValue(row);
    expect((await schedule()).status).toBe(200);
    expect(inserted().length).toBeGreaterThan(0);
    for (const event of inserted()) {
      expect(event.is_encrypted).toBe(true);
      expect(event.title).not.toContain('Salary review');
    }
  });

  it('renames the parts of a split habit encrypted', async () => {
    const key = generateWorkspaceKey();
    mocks.keyRow.mockResolvedValue(await wrappedWith(MASTER_KEY, key));
    Object.assign(habitRow, {
      duration_minutes: 60,
      is_splittable: true,
      min_duration_minutes: 30,
      max_duration_minutes: 30,
      max_instances_per_day: 2,
      ideal_time: '10:00',
    });
    expect((await schedule()).status).toBe(200);
    const titles = store()
      .events()
      .map((event) => decryptField(event.title, key));
    expect(titles).toContain('Salary review (1/2)');
    expect(titles).toContain('Salary review (2/2)');
    for (const event of store().events())
      expect(event.title).not.toContain('Salary review');
  });

  it('stores readable text only for a workspace without a key', async () => {
    mocks.keyRow.mockResolvedValue({ data: null, error: null });
    expect((await schedule()).status).toBe(200);
    expect(inserted().length).toBeGreaterThan(0);
    expect(inserted()[0]).toMatchObject({
      title: 'Salary review',
      is_encrypted: false,
    });
  });
});
