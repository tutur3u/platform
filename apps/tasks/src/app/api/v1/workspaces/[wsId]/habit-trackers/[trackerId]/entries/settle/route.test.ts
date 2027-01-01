// @vitest-environment node
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import postgres from 'postgres';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  habitDbClient,
  installHabitSchema,
  receipts,
  trackers,
  users,
  workspaces,
} from '@/lib/habit-trackers/entry-receipts.test-fixture';
import { DELETE, PATCH } from '../[entryId]/route';
import { POST as createEntry } from '../route';
import { POST as settleEntry } from './route';

const mocks = vi.hoisted(() => ({
  signedIn: vi.fn(),
  member: vi.fn(),
  admin: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: mocks.admin,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.signedIn,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.member,
}));

const key = 'entry:original';
const laterKey = 'entry:later';
const [wsId, otherWs] = workspaces;
const [trackerId, otherTracker, trackerInOtherWs] = trackers;
const [userId, otherUser] = users;
const path = `http://localhost/api/v1/workspaces/${wsId}/habit-trackers/${trackerId}/entries`;
const settledBody = (
  entry: unknown,
  outcome = entry ? 'saved' : 'never_saved'
) => ({
  outcome,
  entry,
  is_own_version: false,
  revision: null,
});
const context = (tracker: string = trackerId, workspace: string = wsId) => ({
  params: Promise.resolve({ wsId: workspace, trackerId: tracker }),
});
const post = (url: string, body: unknown) =>
  new Request(url, { method: 'POST', body: JSON.stringify(body) });
const settle = (operationKey = key, tracker?: string, workspace?: string) =>
  settleEntry(
    post(`${path}/settle`, { idempotency_key: operationKey }),
    context(tracker, workspace)
  );
const create = (
  operationKey = key,
  value = 2,
  tracker?: string,
  workspace?: string
) =>
  createEntry(
    post(path, {
      idempotency_key: operationKey,
      values: { value },
      entry_date: '2026-12-31',
    }),
    context(tracker, workspace)
  );
const signIn = (id: string = userId) =>
  mocks.signedIn.mockResolvedValue({ user: { id } });

beforeEach(() => {
  vi.resetAllMocks();
  signIn();
  mocks.member.mockResolvedValue({ ok: true });
});

describe('settle route validation', () => {
  it.each([
    ['bad key', { idempotency_key: 'short' }],
    ['absent key', {}],
    ['extra body fields', { idempotency_key: key, entry_date: '2026-12-31' }],
    [
      'a different actor in the body',
      { idempotency_key: key, user_id: otherUser },
    ],
  ])('returns 400 for %s before touching receipts', async (_name, body) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: { id: trackerId }, error: null }),
    };
    const from = vi.fn((_table: string) => query);
    const rpc = vi.fn();
    mocks.admin.mockResolvedValue({ from, rpc });
    const response = await settleEntry(post(`${path}/settle`, body), context());
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect(from.mock.calls).toEqual([
      ['workspaces'],
      ['workspace_habit_trackers'],
    ]);
  });

  it('requires a signed-in caller', async () => {
    mocks.signedIn.mockResolvedValue({ user: null });
    expect((await settle()).status).toBe(401);
    expect(mocks.member).not.toHaveBeenCalled();
  });

  it('requires workspace membership', async () => {
    mocks.member.mockResolvedValue({ ok: false });
    expect((await settle()).status).toBe(403);
    expect(mocks.member).toHaveBeenCalledWith(
      expect.objectContaining({ wsId, userId })
    );
  });
});

// Use an empty, disposable PostgreSQL instance via a private Unix socket.
const socket = process.env.HABIT_SETTLE_TEST_SOCKET;
describe.runIf(Boolean(socket))(
  'settlement against the real receipt migration',
  () => {
    const connect = () =>
      postgres({
        host: socket,
        database: 'postgres',
        username: 'habit_fixture',
        max: 1,
        connection: { statement_timeout: 5000 },
        types: {
          numeric: { to: 1700, from: [1700], serialize: String, parse: Number },
          temporal: {
            to: 25,
            from: [1082, 1184],
            serialize: String,
            parse: (value: string) =>
              value
                .replace(' ', 'T')
                .replace(/([+-]\d{2})$/, (offset: string) =>
                  value.includes(' ') ? `${offset}:00` : offset
                ),
          },
        },
      });
    let originalDb: ReturnType<typeof connect>;
    let settleDb: ReturnType<typeof connect>;
    let originalClient: TypedSupabaseClient;
    let settleClient: TypedSupabaseClient;

    beforeAll(async () => {
      originalDb = connect();
      settleDb = connect();
      await installHabitSchema(originalDb);
      await settleDb`set role service_role`;
      originalClient = habitDbClient(originalDb);
      settleClient = habitDbClient(settleDb);
    });
    afterAll(async () => {
      await Promise.all([originalDb?.end(), settleDb?.end()]);
    });
    beforeEach(async () => {
      await originalDb`truncate public.${originalDb(receipts)}, public.workspace_habit_tracker_entries`;
      await originalDb`update public.workspace_habit_trackers set archived_at = null, is_private = false`;
      mocks.admin.mockResolvedValue(settleClient);
    });

    const expectNull = async (response: Response, outcome = 'never_saved') => {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(settledBody(null, outcome));
    };
    const entries = () =>
      originalDb`select * from public.workspace_habit_tracker_entries`;
    const claims = () =>
      originalDb`select * from public.${originalDb(receipts)}`;

    it('returns the current entry for a used key and preserves key replay', async () => {
      const saved = await create();
      expect(saved.status).toBe(201);
      const { entry } = await saved.json();
      const previousClaims = await claims();
      const response = await settle();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(settledBody(entry));
      const replay = await create();
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual({ entry, replayed: true });
      expect(await claims()).toEqual(previousClaims);
    });

    it('returns null when a used entry was deleted and blocks its replay', async () => {
      expect((await create()).status).toBe(201);
      await originalDb`delete from public.workspace_habit_tracker_entries`;
      await expectNull(await settle(), 'removed');
      await expectNull(await settle(), 'removed');
      expect((await create()).status).toBe(409);
      expect(await entries()).toHaveLength(0);
    });

    it('settles to the daily summary another device saved later for the same day', async () => {
      expect((await create()).status).toBe(201);
      const later = await create(laterKey, 4);
      expect(later.status).toBe(201);
      const { entry } = await later.json();
      const response = await settle();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(settledBody(entry));
      expect(entry.values).toEqual({ value: 4 });
      expect(await entries()).toHaveLength(1);
    });

    it('returns unrounded timestamps from the same row for both settle and replay, including edit-back', async () => {
      const saved = await create();
      expect(saved.status).toBe(201);
      const { entry: fresh } = await saved.json();
      expect(fresh.created_at).toBe(fresh.updated_at);

      async function expectVersion(operationKey: string, value: number) {
        const [stored] = await entries();
        const settled = await settle(operationKey);
        const replay = await create(operationKey, value);
        expect(settled.status).toBe(200);
        expect(replay.status).toBe(200);
        const { entry } = await settled.json();
        expect(entry).toMatchObject({
          created_at: stored?.created_at,
          updated_at: stored?.updated_at,
        });
        expect(await replay.json()).toEqual({ entry, replayed: true });
        return entry;
      }

      expect(await expectVersion(key, 2)).toEqual(fresh);
      await originalDb`update public.workspace_habit_tracker_entries set values = '{"value":5}'`;
      const edited = await expectVersion(key, 2);
      expect(edited.updated_at).not.toBe(edited.created_at);
      await originalDb`update public.workspace_habit_tracker_entries set values = '{"value":2}'`;
      const editedBack = await expectVersion(key, 2);
      expect(editedBack.values).toEqual(fresh.values);
      expect(editedBack.updated_at).not.toBe(fresh.updated_at);

      const query = new URLSearchParams({
        expected_updated_at: fresh.updated_at,
      });
      const response = await DELETE(
        new Request(`${path}/${fresh.id}?${query}`, { method: 'DELETE' }),
        {
          params: Promise.resolve({ wsId, trackerId, entryId: fresh.id }),
        }
      );
      expect(response.status).toBe(409);
      expect(await entries()).toHaveLength(1);

      expect((await create(laterKey, 4)).status).toBe(201);
      const replaced = await expectVersion(key, 2);
      expect(replaced).toEqual(await expectVersion(laterKey, 4));
      expect(replaced.updated_at).not.toBe(replaced.created_at);
    });

    it('rejects stale writes after settling and keeps the newer value', async () => {
      const first = await create();
      expect(first.status).toBe(201);
      const { entry: old } = await first.json();
      const later = await create(laterKey, 4);
      expect(later.status).toBe(201);
      const { entry: current } = await later.json();
      expect(await (await settle()).json()).toEqual(settledBody(current));
      const target = {
        params: Promise.resolve({ wsId, trackerId, entryId: old.id }),
      };
      const url = `${path}/${old.id}`;
      const patch = await PATCH(
        new Request(url, {
          method: 'PATCH',
          body: JSON.stringify({
            expected_updated_at: old.updated_at,
            values: { value: 1 },
          }),
        }),
        target
      );
      const query = new URLSearchParams({
        expected_updated_at: old.updated_at,
      });
      const remove = await DELETE(
        new Request(`${url}?${query}`, { method: 'DELETE' }),
        target
      );
      expect(patch.status).toBe(409);
      expect(remove.status).toBe(409);
      expect(await (await settle()).json()).toEqual(settledBody(current));
    });

    it('claims a never-used key, repeats safely, and a delayed original gets 409 without writing', async () => {
      await expectNull(await settle());
      const claimed = await claims();
      expect(claimed).toMatchObject([{ user_id: userId, entry_id: null }]);
      await expectNull(await settle());
      expect((await create()).status).toBe(409);
      expect(await entries()).toHaveLength(0);
      expect(await claims()).toEqual(claimed);
    });

    it('never falls back to an unkeyed write when the receipt RPC disappears after settlement', async () => {
      await expectNull(await settle());
      await originalDb`alter function public.record_habit_tracker_entry_with_receipt rename to hidden_receipt_rpc`;
      try {
        const rejected = await create();
        expect(rejected.status).toBe(503);
        expect(await rejected.json()).toEqual({
          error: 'Keyed habit entry creation is unavailable',
        });
        expect(await entries()).toHaveLength(0);
      } finally {
        await originalDb`alter function public.hidden_receipt_rpc rename to record_habit_tracker_entry_with_receipt`;
      }
      await expectNull(await settle());
    });

    it.each(['commit', 'rollback'] as const)(
      'waits for a running original to %s with no lost data',
      async (end) => {
        const [settler] = await settleDb`select pg_backend_pid() as pid`;
        await originalDb`begin`;
        mocks.admin.mockResolvedValueOnce(originalClient);
        let settling: Promise<Response> | undefined;
        try {
          expect((await create()).status).toBe(201);
          settling = settle();
          await expect
            .poll(async () => {
              const [lock] =
                await originalDb`select pg_backend_pid() = any(pg_blocking_pids(${settler?.pid})) as blocked`;
              return lock?.blocked;
            })
            .toBe(true);
        } finally {
          await originalDb.unsafe(end);
          await settling;
        }
        if (!settling) throw new Error('Settlement did not start');
        const response = await settling;
        expect(response.status).toBe(200);
        if (end === 'commit') {
          expect(await response.json()).toMatchObject({
            entry: { values: { value: 2 } },
          });
          expect(await entries()).toHaveLength(1);
        } else {
          expect(await response.json()).toEqual(settledBody(null));
          expect((await create()).status).toBe(409);
          expect(await entries()).toHaveLength(0);
        }
        expect(await claims()).toHaveLength(1);
      }
    );

    it('enforces caller ownership even when another person already used the key', async () => {
      signIn(otherUser);
      expect((await create()).status).toBe(201);
      signIn();
      await expectNull(await settle());
      expect(await entries()).toMatchObject([{ user_id: otherUser }]);
      expect(await claims()).toHaveLength(2);
    });

    it('enforces workspace and habit ownership even when the same key was used elsewhere', async () => {
      expect((await create(key, 2, otherTracker)).status).toBe(201);
      expect((await create(key, 3, trackerInOtherWs, otherWs)).status).toBe(
        201
      );
      expect((await settle(key, trackerInOtherWs, wsId)).status).toBe(404);
      await expectNull(await settle());
      expect(await entries()).toHaveLength(2);
    });

    it.each(['archived_at = now()', 'is_private = true'])(
      'matches create access when %s',
      async (change) => {
        await originalDb.unsafe(
          `update public.workspace_habit_trackers set ${change}`
        );
        expect((await settle()).status).toBe(404);
        expect((await create()).status).toBe(404);
        expect(await claims()).toHaveLength(0);
      }
    );

    it.each([
      [
        'missing table',
        `alter table public.${receipts} rename to hidden_receipts`,
        `alter table public.hidden_receipts rename to ${receipts}`,
      ],
      [
        'missing column',
        `alter table public.${receipts} rename column entry_id to hidden_entry_id`,
        `alter table public.${receipts} rename column hidden_entry_id to entry_id`,
      ],
      [
        'missing RPC',
        'alter function public.record_habit_tracker_entry_with_receipt rename to hidden_rpc',
        'alter function public.hidden_rpc rename to record_habit_tracker_entry_with_receipt',
      ],
    ])('fails closed with 503 for a %s', async (_name, hide, restore) => {
      await originalDb.unsafe(hide);
      try {
        const response = await settle();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({
          error: 'Habit entry settlement is unavailable',
        });
      } finally {
        await originalDb.unsafe(restore);
      }
      expect(await claims()).toHaveLength(0);
    });
  }
);
