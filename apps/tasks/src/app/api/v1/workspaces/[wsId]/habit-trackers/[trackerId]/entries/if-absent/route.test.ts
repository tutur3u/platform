// @vitest-environment node
import { dispatchEndpoint } from '@tuturuuu/start-bridge/endpoints';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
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
  connectHabitTestDatabase,
  habitDbClient,
  installHabitSchema,
  readHabitDatabaseFile,
  receipts,
  trackers,
  users,
  workspaces,
} from '@/lib/habit-trackers/entry-receipts.test-fixture';
import { endpoints } from '@/runtime/api-registry.bridge.gen';
import { DELETE, PATCH } from '../[entryId]/route';
import { POST as overwrite } from '../route';
import { POST as settle } from '../settle/route';
import { POST as ifAbsent } from './route';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  member: vi.fn(),
  admin: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: mocks.admin,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.user,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.member,
}));

const [wsId, otherWs] = workspaces;
const [trackerId, anotherHabit, otherWsHabit] = trackers;
const [actor, otherActor] = users;
const key = 'entry:phone-a';
const otherKey = 'entry:phone-b';
const path = `http://localhost/api/v1/workspaces/${wsId}/habit-trackers/${trackerId}/entries`;
const context = (tracker: string = trackerId, workspace: string = wsId) => ({
  params: Promise.resolve({ wsId: workspace, trackerId: tracker }),
});
const post = (body: unknown) =>
  new Request(path, { method: 'POST', body: JSON.stringify(body) });
const write = (
  route: typeof ifAbsent,
  operationKey = key,
  value = 2,
  tracker?: string,
  workspace?: string
) =>
  route(
    post({
      idempotency_key: operationKey,
      values: { value },
      entry_date: '2026-12-31',
    }),
    context(tracker, workspace)
  );
const settleKey = (operationKey = key, tracker?: string, workspace?: string) =>
  settle(post({ idempotency_key: operationKey }), context(tracker, workspace));
const settleState = async (operationKey = key) => {
  const response = await settleKey(operationKey);
  expect(response.status).toBe(200);
  return response.json();
};
const noEntry = {
  entry: null,
  outcome: 'never_saved',
  is_own_version: false,
  revision: null,
};
const dayConflict = {
  error: 'This day already has a habit entry',
  code: 'entry_exists',
};
const mutationContext = (entryId: string) => ({
  params: Promise.resolve({ wsId, trackerId, entryId }),
});
type MutateEntry = (
  entryId: string,
  revision: number,
  timestamp?: string
) => Promise<Response>;
const remove: MutateEntry = (entryId, revision, timestamp) => {
  const query = new URLSearchParams({ expected_revision: String(revision) });
  if (timestamp) query.set('expected_updated_at', timestamp);
  return DELETE(
    new Request(`${path}/${entryId}?${query}`, { method: 'DELETE' }),
    mutationContext(entryId)
  );
};
const edit: MutateEntry = (entryId, revision, timestamp) =>
  PATCH(
    new Request(`${path}/${entryId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        expected_revision: revision,
        expected_updated_at: timestamp,
        values: { value: 9 },
      }),
    }),
    mutationContext(entryId)
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ user: { id: actor } });
  mocks.member.mockResolvedValue({ ok: true });
});

it('returns a JSON 400 for a missing operation key and an invalid revision', async () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: { id: trackerId }, error: null }),
  };
  mocks.admin.mockResolvedValue({ from: () => query });
  const response = await ifAbsent(
    post({ entry_date: '2026-12-31', values: { value: 2 } }),
    context()
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: 'Invalid request' });
  for (const bad of [0, -1, 1.25, Number.MAX_SAFE_INTEGER + 1]) {
    for (const result of [
      await remove(trackerId, bad),
      await edit(trackerId, bad),
    ]) {
      expect(result.status).toBe(400);
      expect(await result.json()).toEqual({ error: 'Invalid request' });
    }
  }
});

it('distinguishes a missing route from a real JSON validation error', async () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: { id: trackerId }, error: null }),
  };
  mocks.admin.mockResolvedValue({ from: () => query });
  const request = () =>
    new Request(`${path}/if-absent`, { method: 'POST', body: '{}' });
  const previousEndpoints = endpoints.filter(
    ({ pattern }) => !pattern.endsWith('/entries/if-absent')
  );
  const missing = await dispatchEndpoint(previousEndpoints, request());
  expect(missing?.status).toBe(405);
  expect(await missing?.text()).toBe('');
  const invalid = await dispatchEndpoint(endpoints, request());
  expect(invalid?.status).toBe(400);
  expect(await invalid?.json()).toEqual({ error: 'Invalid request' });
});

const socket = process.env.HABIT_SETTLE_TEST_SOCKET;
describe.runIf(Boolean(socket))(
  'conditional entries and revision guards on PostgreSQL',
  () => {
    type SQL = ReturnType<typeof connectHabitTestDatabase>;
    const migration = () =>
      readHabitDatabaseFile(
        'supabase/migrations/20261229100045_habit_entry_if_absent.sql'
      );
    const rollback = () =>
      readHabitDatabaseFile(
        'rollbacks/20261229100045_habit_entry_if_absent.rollback.sql'
      );
    let first: SQL;
    let second: SQL;
    let firstClient: TypedSupabaseClient;
    let secondClient: TypedSupabaseClient;
    let newSchema = false;
    let firstInTransaction = false;

    beforeAll(async () => {
      first = connectHabitTestDatabase(socket);
      second = connectHabitTestDatabase(socket);
      await installHabitSchema(first);
      await second`set role service_role`;
      firstClient = habitDbClient(first, () => firstInTransaction);
      secondClient = habitDbClient(second);
    });
    afterAll(async () => {
      await Promise.all([first?.end(), second?.end()]);
    });
    beforeEach(async () => {
      if (!newSchema) {
        await first.unsafe(migration());
        newSchema = true;
      }
      await first`truncate public.${first(receipts)}, public.workspace_habit_tracker_entries`;
      await first`update public.workspace_habit_trackers set archived_at = null, is_private = false, tracking_mode = 'daily_summary'`;
      mocks.admin.mockResolvedValue(secondClient);
    });

    async function overlap<T, U>(
      hold: () => Promise<T>,
      rival: () => Promise<U>,
      outcome: 'commit' | 'rollback' = 'commit'
    ) {
      const [waiter] = await second`select pg_backend_pid() as pid`;
      await first`begin`;
      firstInTransaction = true;
      mocks.admin.mockResolvedValueOnce(firstClient);
      let firstResult: T;
      let pending: Promise<U> | undefined;
      try {
        firstResult = await hold();
        pending = rival();
        await expect
          .poll(async () => {
            const [lock] =
              await first`select pg_backend_pid() = any(pg_blocking_pids(${waiter?.pid})) as blocked`;
            return lock?.blocked;
          })
          .toBe(true);
      } finally {
        await first.unsafe(outcome);
        firstInTransaction = false;
        await pending;
      }
      return [firstResult, await pending] as const;
    }
    const current = () =>
      first`select * from public.workspace_habit_tracker_entries`;
    const used = () => first`select * from public.${first(receipts)}`;
    const withoutTimestampTrigger = async (run: () => Promise<void>) => {
      await first`alter table public.workspace_habit_tracker_entries disable trigger workspace_habit_tracker_entries_updated_at`;
      try {
        await run();
      } finally {
        await first`alter table public.workspace_habit_tracker_entries enable trigger workspace_habit_tracker_entries_updated_at`;
      }
    };
    const changeValue = (value: number) =>
      first`update public.workspace_habit_tracker_entries set values = ${first.json({ value })}`;

    it.each([
      ['A then B', key, otherKey],
      ['B then A', otherKey, key],
    ])(
      'two simultaneous first creates (%s): one winner and the loser can retry when the day is empty',
      async (_order, winner, loser) => {
        const [left, right] = await overlap(
          () => write(ifAbsent, winner, 2),
          () => write(ifAbsent, loser, 4)
        );
        expect(left.status).toBe(201);
        expect(right?.status).toBe(409);
        expect(await right?.json()).toEqual(dayConflict);
        expect(await current()).toMatchObject([{ values: { value: 2 } }]);
        expect(await used()).toMatchObject([{ idempotency_key: winner }]);
        await first`delete from public.workspace_habit_tracker_entries`;
        expect((await write(ifAbsent, loser, 4)).status).toBe(201);
        expect(await current()).toMatchObject([{ values: { value: 4 } }]);
      }
    );

    it('lets a waiting device create the entry when the first device rolls back', async () => {
      const [left, right] = await overlap(
        () => write(ifAbsent),
        () => write(ifAbsent, otherKey, 4),
        'rollback'
      );
      expect(left.status).toBe(201);
      expect(right?.status).toBe(201);
      expect(await current()).toMatchObject([{ values: { value: 4 } }]);
      expect(await used()).toMatchObject([{ idempotency_key: otherKey }]);
    });

    it('replays a simultaneous same-key if-absent create after a lost reply without another write', async () => {
      const [firstSave, replay] = await overlap(
        () => write(ifAbsent),
        () => write(ifAbsent)
      );
      expect(firstSave.status).toBe(201);
      expect(replay?.status).toBe(200);
      const { entry } = await firstSave.json();
      expect(await replay?.json()).toEqual({ entry, replayed: true });
      expect(await current()).toMatchObject([{ id: entry.id, revision: 1 }]);
      expect(await used()).toHaveLength(1);
    });

    it.each([
      ['ordinary create first', overwrite, ifAbsent, 409, 2],
      ['if-absent first', ifAbsent, overwrite, 201, 4],
    ] as const)(
      'handles simultaneous creates with %s',
      async (_name, leftWrite, rightWrite, status, finalValue) => {
        const [left, right] = await overlap(
          () => write(leftWrite),
          () => write(rightWrite, otherKey, 4)
        );
        expect(left.status).toBe(201);
        expect(right?.status).toBe(status);
        expect(await current()).toMatchObject([
          { values: { value: finalValue } },
        ]);
      }
    );

    it.each([
      ['A then B', key, otherKey],
      ['B then A', otherKey, key],
    ])(
      'refuses simultaneous replacement creates on an occupied day (%s)',
      async (_name, firstKey, secondKey) => {
        expect((await write(overwrite, 'entry:occupied', 6)).status).toBe(201);
        mocks.admin.mockResolvedValueOnce(firstClient);
        const results = await Promise.all([
          write(ifAbsent, firstKey),
          write(ifAbsent, secondKey, 4),
        ]);
        for (const result of results) {
          expect(result.status).toBe(409);
          expect(await result.json()).toEqual(dayConflict);
        }
        expect(await current()).toMatchObject([
          { values: { value: 6 }, revision: 1 },
        ]);
        expect(await used()).toMatchObject([
          { idempotency_key: 'entry:occupied' },
        ]);
      }
    );

    it.each([
      [overwrite, ifAbsent],
      [ifAbsent, overwrite],
    ])(
      'replays across create routes and keeps the two existing 409 errors',
      async (save, retry) => {
        const created = await save(
          post({
            idempotency_key: key,
            entry_date: '2026-12-31',
            values: { value: 2 },
          }),
          context()
        );
        expect(created.status).toBe(201);
        const { entry } = await created.json();
        const replay = await write(retry);
        expect(replay.status).toBe(200);
        expect(await replay.json()).toEqual({ entry, replayed: true });
        const different = await write(ifAbsent, key, 3);
        expect(different.status).toBe(409);
        expect(await different.json()).toEqual({
          error: 'This operation key was already used for a different entry',
        });
        await first`delete from public.workspace_habit_tracker_entries`;
        expect(await used()).toMatchObject([
          { entry_id: null, entry_revision: null },
        ]);
        const gone = await write(ifAbsent);
        expect(gone.status).toBe(409);
        expect(await gone.json()).toEqual({
          error:
            'This operation was already applied and its entry has since been removed',
        });
      }
    );

    it.each([
      ['ordinary', overwrite],
      ['if-absent', ifAbsent],
    ] as const)(
      'settles a key before a simultaneous late %s original and never writes the entry',
      async (_label, original) => {
        const [settlement, late] = await overlap(
          () => settleKey(),
          () => write(original)
        );
        expect(await settlement.json()).toEqual(noEntry);
        expect(late?.status).toBe(409);
        expect(await late?.json()).toEqual({
          error: 'This operation key was already used for a different entry',
        });
        expect((await write(overwrite)).status).toBe(409);
        expect(await current()).toHaveLength(0);
      }
    );

    it('keeps a different device’s entry through settle, concurrent save, and if-absent', async () => {
      expect(await settleState()).toEqual(noEntry);
      expect((await write(overwrite, otherKey, 4)).status).toBe(201);
      const refused = await write(ifAbsent, 'entry:replacement', 3);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toEqual(dayConflict);
      expect(await current()).toMatchObject([{ values: { value: 4 } }]);
    });

    it('scopes settle and if-absent keys by caller, workspace and habit', async () => {
      mocks.user.mockResolvedValue({ user: { id: otherActor } });
      expect((await write(ifAbsent)).status).toBe(201);
      mocks.user.mockResolvedValue({ user: { id: actor } });
      expect(await settleState()).toEqual(noEntry);
      for (const [habit, workspace] of [
        [anotherHabit, wsId],
        [otherWsHabit, otherWs],
      ]) {
        expect((await write(ifAbsent, key, 7, habit, workspace)).status).toBe(
          201
        );
      }
      const denied = await write(ifAbsent, key, 9, otherWsHabit, wsId);
      expect(denied.status).toBe(404);
      expect(await denied.json()).toEqual({ error: 'Habit tracker not found' });
      expect(
        await (await settleKey('entry:isolated', anotherHabit)).json()
      ).toEqual(noEntry);
      await first`update public.workspace_habit_trackers set archived_at = now() where id = ${trackerId}`;
      const archived = await write(ifAbsent);
      expect(archived.status).toBe(404);
      expect(await archived.json()).toEqual({
        error: 'Habit tracker not found',
      });
    });

    it('creates multiple events on the same day for event-log habits', async () => {
      await first`update public.workspace_habit_trackers set tracking_mode = 'event_log'`;
      expect((await write(ifAbsent)).status).toBe(201);
      expect((await write(ifAbsent, otherKey)).status).toBe(201);
      expect(await current()).toHaveLength(2);
    });

    it('proves fresh and replacement writes only for the key that wrote that revision', async () => {
      const response = await write(overwrite);
      expect(response.status).toBe(201);
      const { entry } = await response.json();
      expect(entry).not.toHaveProperty('revision');
      expect(await settleState()).toEqual({
        entry,
        outcome: 'saved',
        is_own_version: true,
        revision: 1,
      });
      const latest = await write(overwrite, otherKey, 4);
      expect(latest.status).toBe(201);
      const { entry: newEntry } = await latest.json();
      expect(await settleState()).toEqual({
        entry: newEntry,
        outcome: 'saved',
        is_own_version: false,
        revision: 2,
      });
      expect(await settleState(otherKey)).toEqual({
        entry: newEntry,
        outcome: 'saved',
        is_own_version: true,
        revision: 2,
      });
    });

    it.each([true, false])(
      'invalidates proof inside one transaction, including edit-back and no-op writes (edit-back=%s)',
      async (editBack) => {
        await first`begin`;
        firstInTransaction = true;
        try {
          mocks.admin.mockResolvedValue(firstClient);
          expect((await write(ifAbsent)).status).toBe(201);
          const fresh = await settleState();
          expect(fresh).toMatchObject({ is_own_version: true, revision: 1 });
          if (editBack) await changeValue(8);
          await changeValue(2);
          const changed = await settleState();
          expect(changed).toMatchObject({
            is_own_version: false,
            revision: editBack ? 3 : 2,
          });
          expect(changed.entry.values).toEqual(fresh.entry.values);
          expect(changed.entry.updated_at).toBe(fresh.entry.updated_at);
        } finally {
          await first`commit`;
          firstInTransaction = false;
        }
      }
    );

    it('rejects stale delete and patch when updated_at is unchanged and keeps the edit', async () => {
      expect((await write(ifAbsent)).status).toBe(201);
      const { entry, revision, is_own_version } = await settleState();
      expect(is_own_version).toBe(true);
      await withoutTimestampTrigger(async () => {
        await changeValue(8);
        const changed = await settleState();
        expect(changed).toMatchObject({ is_own_version: false, revision: 2 });
        expect(changed.entry.updated_at).toBe(entry.updated_at);
        expect(
          (await remove(entry.id, revision, entry.updated_at)).status
        ).toBe(409);
        expect((await edit(entry.id, revision, entry.updated_at)).status).toBe(
          409
        );
        expect(await current()).toMatchObject([{ values: { value: 8 } }]);
        expect((await edit(entry.id, 2, entry.updated_at)).status).toBe(200);
        expect(await current()).toMatchObject([
          { values: { value: 9 }, revision: 3 },
        ]);
      });
    });

    it.each([remove, edit])(
      'rechecks expected revision after waiting for a concurrent edit (%#)',
      async (mutate) => {
        expect((await write(ifAbsent)).status).toBe(201);
        const { entry, revision } = await settleState();
        await withoutTimestampTrigger(async () => {
          const [, result] = await overlap(
            async () => {
              // The held statement edits under the original connection; only the
              // racing route needs a fresh admin client from the second connection.
              mocks.admin.mockReset().mockResolvedValue(secondClient);
              await changeValue(8);
            },
            () => mutate(entry.id, revision, entry.updated_at)
          );
          expect(result?.status).toBe(409);
          expect(await current()).toMatchObject([
            { values: { value: 8 }, revision: 2 },
          ]);
        });
      }
    );

    it('reads a consistent revision and value before and after a concurrent edit commits', async () => {
      expect((await write(ifAbsent)).status).toBe(201);
      await first`begin`;
      try {
        await changeValue(4);
        const state = await settleState();
        expect(state).toMatchObject({
          entry: { values: { value: 2 } },
          is_own_version: true,
          revision: 1,
        });
      } finally {
        await first`commit`;
      }
      expect(await settleState()).toMatchObject({
        entry: { values: { value: 4 } },
        is_own_version: false,
        revision: 2,
      });
    });

    it('assigns revisions on insert and update even when the caller sends different values', async () => {
      await first`insert into public.workspace_habit_tracker_entries (ws_id, tracker_id, user_id, revision)
      values (${wsId}, ${trackerId}, ${actor}, 99)`;
      expect(await current()).toMatchObject([{ revision: 1 }]);
      await first`update public.workspace_habit_tracker_entries set revision = 99`;
      expect(await current()).toMatchObject([{ revision: 2 }]);
    });

    it('returns no proof for revisions beyond the JSON safe integer range', async () => {
      expect((await write(ifAbsent)).status).toBe(201);
      await first`alter table public.workspace_habit_tracker_entries disable trigger workspace_habit_tracker_entries_revision`;
      try {
        await first`update public.workspace_habit_tracker_entries set revision = 9007199254740992`;
        expect(await settleState()).toMatchObject({
          entry: { values: { value: 2 } },
          is_own_version: false,
          revision: null,
        });
      } finally {
        await first`alter table public.workspace_habit_tracker_entries enable trigger workspace_habit_tracker_entries_revision`;
      }
    });

    it('rolls back populated revisions, preserves old create and rejects new writes until re-applied', async () => {
      expect((await write(ifAbsent)).status).toBe(201);
      const { entry } = await settleState();
      expect(await used()).toMatchObject([{ entry_revision: 1 }]);
      await first.unsafe(rollback());
      newSchema = false;
      expect(await settleState()).toEqual({
        entry,
        outcome: 'saved',
        is_own_version: false,
        revision: null,
      });
      expect((await write(ifAbsent, otherKey)).status).toBe(501);
      expect((await edit(entry.id, 1)).status).toBe(501);
      expect((await remove(entry.id, 1)).status).toBe(501);
      expect(await current()).toHaveLength(1);
      expect((await write(overwrite, otherKey, 5)).status).toBe(201);
      await first.unsafe(migration());
      newSchema = true;
      expect(await settleState()).toMatchObject({
        entry: { values: { value: 5 } },
        is_own_version: false,
        revision: 1,
      });
      expect(await settleState(otherKey)).toMatchObject({
        is_own_version: false,
        revision: 1,
      });
      expect(await used()).toMatchObject([
        { entry_revision: null },
        { entry_revision: null },
      ]);
      expect((await write(overwrite, 'entry:after-apply', 6)).status).toBe(201);
      expect(await settleState('entry:after-apply')).toMatchObject({
        is_own_version: true,
        revision: 2,
      });
    });

    it('times out on a held receipts table, leaves no partial schema and retries cleanly', async () => {
      await first.unsafe(rollback());
      newSchema = false;
      await second`reset role`;
      await second`begin`;
      try {
        await second`lock table public.${second(receipts)} in access share mode`;
        await first`set statement_timeout = '8s'`;
        await expect(first.unsafe(migration())).rejects.toMatchObject({
          code: '55P03',
        });
      } finally {
        await first`rollback`;
        await first`set statement_timeout = '5s'`;
        await second`rollback`;
        await second`set role service_role`;
      }
      const [status] = await first`select exists(select from pg_attribute
      where attrelid = 'public.workspace_habit_tracker_entries'::regclass and attname = 'revision' and not attisdropped) as has_revision`;
      expect(status?.has_revision).toBe(false);
      await first.unsafe(migration());
      newSchema = true;
      expect((await write(ifAbsent)).status).toBe(201);
    }, 12_000);
  }
);
