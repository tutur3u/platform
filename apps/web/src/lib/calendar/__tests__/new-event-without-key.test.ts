// @vitest-environment node
import {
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

vi.mock('server-only', () => ({}));

const WS = '00000000-0000-4000-8000-0000000000a1';
const HABIT = '00000000-0000-4000-8000-0000000000d1';
const MASTER_KEY = 'synthetic-master-key';

// The encryption module is the real one. The runtime settings are absent.
const mocks = vi.hoisted(() => ({
  keyRow: vi.fn(),
  rpc: vi.fn(),
  writes: [] as string[],
}));

/** A client without rows that records every write. */
const client = {
  auth: {
    admin: {
      getUserById: async () => ({
        data: {
          user: {
            email: 'host@tuturuuu.com',
            email_confirmed_at: '2026-01-01',
            identities: [{ provider: 'email', identity_data: {} }],
          },
        },
        error: null,
      }),
    },
  },
  rpc: mocks.rpc,
  from: (table: string) => {
    const keys = table === 'workspace_encryption_keys';
    const query: any = {
      maybeSingle: keys
        ? mocks.keyRow
        : async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
      // biome-ignore lint/suspicious/noThenProperty: a query is awaited.
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve),
    };
    for (const name of 'select eq neq gt gte lt lte in is order limit'.split(
      ' '
    ))
      query[name] = () => query;
    for (const name of ['insert', 'update', 'upsert', 'delete'])
      query[name] = () => {
        if (!keys) mocks.writes.push(`${name} ${table}`);
        return keys
          ? Promise.resolve({ error: new Error('no key is created here') })
          : query;
      };
    return query;
  },
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => client,
}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  getHostMeetingTier: async () => 'FREE',
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  WorkspaceNotFoundError: class WorkspaceNotFoundError extends Error {},
  normalizeWorkspaceId: async () => WS,
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async () => ({
    ok: true,
    user: { id: 'actor' },
    supabase: { rpc: async () => ({ data: true, error: null }) },
  }),
}));

import { POST } from '@/app/api/v1/workspaces/[wsId]/meetings/route';
import {
  encryptEventForStorage,
  encryptGoogleSyncEvents,
} from '@/lib/workspace-encryption';
import { scheduleHabit } from '../habit-scheduler';
import { scheduleWorkspace } from '../unified-scheduler';

const schedule = () =>
  POST(
    new NextRequest(`https://web.test/api/v1/workspaces/${WS}/meetings`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Salary review',
        time: '2026-09-06T10:00:00Z',
        schedule: { endTime: '2026-09-06T11:00:00Z' },
      }),
    }),
    { params: Promise.resolve({ wsId: WS }) }
  );

const habit = {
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
} as unknown as Parameters<typeof scheduleHabit>[2];

const wrappedWith = async (masterKey: string) => ({
  data: {
    encrypted_key: await encryptWorkspaceKey(generateWorkspaceKey(), masterKey),
  },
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
  mocks.writes.length = 0;
  mocks.rpc.mockResolvedValue({
    data: {
      meeting: { id: 'meeting', creator: { display_name: 'Host' } },
      calendar_event: { id: 'event', start_at: '', end_at: '' },
    },
    error: null,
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

  it.each([undefined, '0'])(
    'refuses a scheduled meeting (encryption setting: %s)',
    async (setting) => {
      vi.stubEnv('ENCRYPTION_REQUIRED', setting);
      const response = await schedule();
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 'E2EE_KEY_UNAVAILABLE',
      });
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.writes).toEqual([]);
    }
  );

  it('schedules nothing', async () => {
    for (const run of [
      () => scheduleHabit(client as never, WS, habit),
      () => scheduleWorkspace(client as never, WS, { forceReschedule: true }),
    ])
      await expect(run()).rejects.toMatchObject({
        code: 'ENCRYPTION_UNAVAILABLE',
      });
    expect(mocks.writes).toEqual([]);
  });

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
  it('stores a scheduled meeting encrypted', async () => {
    mocks.keyRow.mockImplementation(() => wrappedWith(MASTER_KEY));
    expect((await schedule()).status).toBe(200);
    const [, args] = mocks.rpc.mock.calls[0]!;
    expect(args.p_is_encrypted).toBe(true);
    expect(args.p_encrypted_title).not.toContain('Salary review');
  });

  it('stores readable text only for a workspace without a key', async () => {
    mocks.keyRow.mockResolvedValue({ data: null, error: null });
    expect((await schedule()).status).toBe(200);
    expect(mocks.rpc.mock.calls[0]![1]).toMatchObject({
      p_encrypted_title: 'Salary review',
      p_is_encrypted: false,
    });
  });
});
