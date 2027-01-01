import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import {
  listOwnHabitTrackerEntries,
  archiveHabitTracker,
  deleteHabitTrackerEntry,
  restoreHabitTracker,
  updateHabitTracker,
  updateHabitTrackerEntry,
} from './edits';
import {
  type Row,
  type SupabaseTables,
  Query,
  database,
  READ,
  habit,
  plan,
  entry,
  habits,
  input,
} from './edits.test-fixture';
import { getHabitTrackerDetail, listHabitTrackerCards } from './service';
import { createHabitTracker } from './writes';

describe('editing a habit', () => {
  it('writes only what the request names', async () => {
    const row: Row = { ...habit, ...plan, rest_days: [0], name: 'Water' };
    const saved = await updateHabitTracker(
      database(habits(row)),
      'ws-1',
      'habit-1',
      { target_value: 3, expected_updated_at: READ },
      '2026-12-30'
    );
    expect(saved).toMatchObject({ target_value: 3, rest_days: [0] });
    expect(row).toEqual({
      ...habit,
      ...plan,
      rest_days: [0],
      target_value: 3,
      // The goal up to 29 December, which is day 2554.
      plan_history: { v: 1, was: [[2554, 2, 1, 0]], pauses: [] },
    });
  });

  it('refuses an edit made from an older copy', async () => {
    const row = { ...habit, updated_at: '2026-12-30T06:00:00.5+00:00' };
    const edit = updateHabitTracker(database(habits(row)), 'ws-1', 'habit-1', {
      name: 'Tea',
      expected_updated_at: READ,
    });
    await expect(edit).rejects.toMatchObject({ status: 409 });
    expect(row.name).toBe('Water');
  });

  it('refuses when the habit changes between reading and writing', async () => {
    const row: Row = { ...habit };
    const tables = habits(row);
    const from = () => {
      const query = new Query(tables.workspace_habit_trackers);
      const { update } = query;
      query.update = (changes) => {
        row.updated_at = 'later';
        return update.call(query, changes);
      };
      return query;
    };
    await expect(
      updateHabitTracker(
        { from } as unknown as TypedSupabaseClient,
        'ws-1',
        'habit-1',
        { name: 'Tea', expected_updated_at: READ }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(row.name).toBe('Water');
  });

  it('accepts an edit made from the current copy', async () => {
    const row = { ...habit };
    await updateHabitTracker(database(habits(row)), 'ws-1', 'habit-1', {
      name: 'Tea',
      expected_updated_at: READ,
    });
    expect(row.name).toBe('Tea');
  });

  it('keeps days off beside days in a week', async () => {
    const row: Row = { ...habit, ...plan };
    const db = database(habits(row));
    await updateHabitTracker(db, 'ws-1', 'habit-1', {
      weekly_days: 3,
      expected_updated_at: READ,
    });
    await updateHabitTracker(db, 'ws-1', 'habit-1', {
      rest_days: [6, 0, 6],
      expected_updated_at: READ,
    });
    expect(row).toMatchObject({ rest_days: [0, 6], weekly_days: 3 });
    await updateHabitTracker(db, 'ws-1', 'habit-1', {
      weekly_days: null,
      expected_updated_at: READ,
    });
    expect(row).toMatchObject({ rest_days: [0, 6], weekly_days: null });
  });

  it('says when a history is too long, and saves nothing of the edit', async () => {
    const row: Row = { ...habit, ...plan };
    const db = database(habits(row), {
      code: '23514',
      message: 'violates check "plan_history_strict_payload_size_check"',
    });
    await expect(
      updateHabitTracker(db, 'ws-1', 'habit-1', {
        target_value: 3,
        plan_history: { v: 1, was: [[2555, 2, 0, 0]], pauses: [] },
        expected_updated_at: READ,
      })
    ).rejects.toMatchObject({ status: 413 });
    expect(row.target_value).toBe(2);
  });
});

describe('before the new columns reach a database', () => {
  it('reads and edits as before, and never drops a private mark', async () => {
    const row = { ...habit };
    const db = database(habits(row));
    const saved = await updateHabitTracker(db, 'ws-1', 'habit-1', {
      name: 'Tea',
      is_private: false,
      rest_days: [],
    });
    expect(saved).not.toHaveProperty('is_private');
    expect(Object.keys(row)).toEqual(Object.keys(habit));
    await expect(
      updateHabitTracker(db, 'ws-1', 'habit-1', { is_private: true })
    ).rejects.toMatchObject({ status: 501 });
  });

  it('refuses a new private habit, and creates an ordinary one', async () => {
    const rows: Row[] = [];
    const missing = { code: 'PGRST204' };
    await expect(
      createHabitTracker(database(habits(), missing), 'ws-1', 'me', {
        ...input,
        is_private: true,
      })
    ).rejects.toMatchObject({ status: 501 });
    await createHabitTracker(
      database({ workspace_habit_trackers: rows }),
      'ws-1',
      'me',
      { ...input, is_private: false, rest_days: [], plan_history: {} }
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('is_private');
    expect(rows[0]).not.toHaveProperty('plan_history');
  });
});

describe('private habits', () => {
  const secret = {
    ...{ ...habit, ...plan, id: 'habit-2', is_private: true },
    created_by: 'me',
  };
  const db = database(habits({ ...habit, ...plan }, secret));

  it('are missing unless an app asks for them', async () => {
    const ids = async (options?: { private: boolean }) =>
      (
        await listHabitTrackerCards(db, 'ws-1', 'me', 'self', null, options)
      ).trackers.map((card) => card.tracker.id);
    expect(await ids()).toEqual(['habit-1']);
    expect(await ids({ private: true })).toEqual(['habit-1', 'habit-2']);
    await expect(
      getHabitTrackerDetail(db, 'ws-1', 'habit-2', 'me', 'self')
    ).rejects.toMatchObject({ status: 404 });
    const detail = await getHabitTrackerDetail(
      db,
      'ws-1',
      'habit-2',
      'me',
      'self',
      null,
      { private: true }
    );
    expect(detail.tracker.is_private).toBe(true);
  });
});

describe('an empty list', () => {
  it('says whether a habit can have days off and days in a week', async () => {
    const list = (tables: SupabaseTables) =>
      listHabitTrackerCards(tables, 'ws-1', 'me', 'self');
    const ready = database(habits());
    expect((await list(ready)).supports_plan).toBe(true);
    const without = (missing: string) =>
      ({
        ...ready,
        from: (table: string) => {
          const query = new Query([]);
          const { select } = query;
          query.select = (columns?: string) =>
            columns?.split(', ').includes(missing) &&
            table === 'workspace_habit_trackers'
              ? new Query([], { code: '42703' }).failing()
              : select.call(query);
          return query;
        },
      }) as unknown as SupabaseTables;
    for (const column of Object.keys(plan)) {
      expect((await list(without(column))).supports_plan).toBe(false);
    }
  });
});

describe('archived habits', () => {
  it('are listed on request and come back once', async () => {
    const row: Row = { ...habit, archived_at: READ, is_active: false };
    const db = database(habits(row));
    const list = async (archived: boolean) =>
      (
        await listHabitTrackerCards(db, 'ws-1', 'me', 'self', null, {
          archived,
        })
      ).trackers.length;
    expect([await list(false), await list(true)]).toEqual([0, 1]);
    const first = await restoreHabitTracker(db, 'ws-1', 'habit-1');
    expect(first).toMatchObject({ archived_at: null, is_active: true });
    await restoreHabitTracker(db, 'ws-1', 'habit-1');
    expect(await list(false)).toBe(1);
  });

  it('come back with the days without them noted once', async () => {
    // Day 2555 is 30 December 2026.
    const back = async (pauses: [number, number][], today: string) => {
      const row: Row = {
        ...habit,
        ...plan,
        archived_at: READ,
        plan_history: { v: 1, was: [], pauses },
      };
      const db = database(habits(row));
      await restoreHabitTracker(db, 'ws-1', 'habit-1', today);
      await restoreHabitTracker(db, 'ws-1', 'habit-1', '2027-02-01');
      return (row.plan_history as { pauses: unknown }).pauses;
    };
    expect(await back([], '2027-01-01')).toEqual([[2555, 2557]]);
    expect(await back([[2550, 0]], '2027-01-01')).toEqual([[2550, 2557]]);
    expect(await back([[9, 10]], '2026-12-30')).toEqual([[9, 10]]);
  });

  it('count the days away by the own calendar of the person', async () => {
    // 00:30 on 2 January in Vietnam. Day 2558 is that day.
    vi.useFakeTimers({ now: new Date('2027-01-01T17:30:00Z') });
    try {
      const away = async (
        gone: string | undefined,
        back: string,
        hours = 0
      ) => {
        const row: Row = { ...habit, ...plan };
        const db = database(habits(row));
        for (let time = 0; time < 2; time++) {
          vi.setSystemTime(new Date('2027-01-01T17:30:00Z'));
          await archiveHabitTracker(db, 'ws-1', 'habit-1', { today: gone });
          vi.advanceTimersByTime(hours * 36e5);
          await restoreHabitTracker(db, 'ws-1', 'habit-1', back);
        }
        return row.plan_history;
      };
      for (const gone of ['2027-01-02', undefined]) {
        // An empty history stays empty, so an older app can edit the goal.
        expect(await away(gone, '2027-01-02')).toEqual({});
        // The second time starts no earlier than the first one ended.
        expect(await away(gone, '2027-01-04', 40)).toEqual({
          v: 1,
          was: [],
          pauses: [[2558, 2560]],
        });
      }
      // A teammate to the east brings it back after minutes, on a later day.
      expect(await away('2027-01-01', '2027-01-02')).toEqual({});
      // 00:30 and 17:00 on 1 January, eight hours behind UTC.
      const row: Row = { ...habit, ...plan };
      const db = database(habits(row));
      vi.setSystemTime(new Date('2027-01-01T08:30:00Z'));
      await archiveHabitTracker(db, 'ws-1', 'habit-1');
      vi.setSystemTime(new Date('2027-01-02T01:00:00Z'));
      await restoreHabitTracker(db, 'ws-1', 'habit-1');
      expect(row.plan_history).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it('can always be archived, also with a full history', async () => {
    const pauses = Array.from({ length: 200 }, (_, at) => [at * 2, at * 2 + 1]);
    const row: Row = {
      ...habit,
      ...plan,
      plan_history: { v: 1, was: [], pauses },
    };
    const today = '2026-12-30';
    await archiveHabitTracker(database(habits(row)), 'ws-1', 'habit-1', {
      today,
    });
    expect(row.archived_at).toBeTruthy();
    expect(row.plan_history).toEqual({ v: 1, was: [], pauses });
  });

  it('are not archived or restored from an old copy', async () => {
    const row: Row = { ...habit };
    const db = database(habits(row));
    const old = '2026-12-29T05:00:00+00:00';
    const archive = (expected: string) =>
      archiveHabitTracker(db, 'ws-1', 'habit-1', { expected });
    const restore = (expected: string) =>
      restoreHabitTracker(db, 'ws-1', 'habit-1', '2026-12-30', expected);
    await expect(archive(old)).rejects.toMatchObject({ status: 409 });
    expect(row.archived_at).toBeNull();
    await archive(READ);
    // A repeat after a lost answer finds it done.
    await archive(old);
    await expect(restore(old)).rejects.toMatchObject({ status: 409 });
    expect(row.archived_at).toBeTruthy();
    await restore(READ);
    expect((await restore(old)).archived_at).toBeNull();
  });

  it('come back once when two requests ask at the same time', async () => {
    const row: Row = { ...habit, archived_at: READ, is_active: false };
    let others = 1;
    const db = {
      from: () => {
        const query = new Query([row]);
        const { update } = query;
        query.update = (changes) => {
          if (others-- > 0) {
            Object.assign(row, { archived_at: null, updated_at: 'later' });
          }
          return update.call(query, changes);
        };
        return query;
      },
    } as unknown as SupabaseTables;
    const back = await restoreHabitTracker(db, 'ws-1', 'habit-1');
    expect(back).toMatchObject({ archived_at: null, updated_at: 'later' });
  });

  it('are not archived over a change that arrives meanwhile', async () => {
    const archive = async (meanwhile: Row) => {
      const row: Row = { ...habit, ...plan };
      const db = {
        from: () => {
          const query = new Query([row]);
          const { update } = query;
          query.update = (changes) => {
            Object.assign(row, { updated_at: 'later' }, meanwhile);
            return update.call(query, changes);
          };
          return query;
        },
      } as unknown as SupabaseTables;
      const answer = await archiveHabitTracker(db, 'ws-1', 'habit-1', {
        today: '2026-12-30',
      }).catch((error: unknown) => error);
      return { answer, row };
    };
    const plan_history = { v: 1, was: [[2550, 1, 0, 0]], pauses: [] };
    const edited = await archive({ plan_history });
    expect(edited.answer).toMatchObject({ status: 409 });
    expect(edited.row).toMatchObject({ archived_at: null, plan_history });
    const gone = await archive({ archived_at: 'then' });
    expect(gone.answer).toBeUndefined();
    expect(gone.row.archived_at).toBe('then');
  });

  it('are archived without a pause while the database cannot keep one', async () => {
    const row: Row = { ...habit, ...plan };
    let refused = 0;
    const db = {
      from: () => {
        const query = new Query([row], { code: 'PGRST204' });
        const { update } = query;
        query.update = (changes) => {
          if ('plan_history' in changes) {
            refused += 1;
            return update.call(query, changes);
          }
          return update.call(new Query([row]), changes);
        };
        return query;
      },
    } as unknown as SupabaseTables;
    await archiveHabitTracker(db, 'ws-1', 'habit-1', { today: '2026-12-30' });
    expect(refused).toBe(1);
    expect(row.archived_at).toBeTruthy();
    expect(row.plan_history).toEqual({});
  });

  it('stay archived with their history when it can take no more', async () => {
    const back = async (count: number) => {
      const row: Row = {
        ...habit,
        ...plan,
        archived_at: READ,
        is_active: false,
        plan_history: {
          v: 1,
          was: [[9, 4, 0, 0]],
          pauses: Array.from({ length: count }, (_, at) => [
            10 + at * 2,
            11 + at * 2,
          ]),
        },
      };
      const before = structuredClone(row);
      const answer = await restoreHabitTracker(
        database(habits(row)),
        'ws-1',
        'habit-1',
        '2027-01-01'
      ).catch((error: unknown) => error);
      return { answer, before, row };
    };
    const last = await back(199);
    expect(last.answer).toMatchObject({
      archived_at: null,
      plan_history: { was: [[9, 4, 0, 0]] },
    });
    const full = await back(200);
    expect(full.answer).toMatchObject({ status: 413 });
    expect(full.row).toEqual(full.before);
  });

  it('say when the database cannot keep the pause yet', async () => {
    const row = { ...habit, ...plan, archived_at: READ };
    await expect(
      restoreHabitTracker(
        database(habits(row), { code: 'PGRST204' }),
        'ws-1',
        'habit-1'
      )
    ).rejects.toMatchObject({ status: 501 });
  });

  it('stay archived when another habit took the place', async () => {
    const row = { ...habit, archived_at: READ };
    await expect(
      restoreHabitTracker(
        database(habits(row), { code: '23505' }),
        'ws-1',
        'habit-1'
      )
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe('entries', () => {
  it('are not deleted when another device changed them', async () => {
    const rows: Row[] = [
      entry('a', '2026-12-02', 15),
      entry('b', '2026-12-02'),
    ];
    const db = database({ workspace_habit_tracker_entries: rows });
    const remove = (id: string, expected?: string, user = 'me') =>
      deleteHabitTrackerEntry(db, 'ws-1', 'habit-1', id, user, expected);
    await expect(
      remove('a', '2026-12-01T05:00:00+00:00')
    ).rejects.toMatchObject({ status: 409 });
    await remove('a', READ, 'other');
    expect(rows).toHaveLength(2);
    await remove('a', READ);
    await remove('a', READ);
    await remove('b');
    expect(rows).toEqual([]);
  });

  const own = [
    entry('c', '2026-12-02'),
    entry('a', '2026-12-02'),
    entry('b', '2026-12-01'),
    entry('d', '2026-12-03'),
  ];

  it('come in pages without a gap or a double, also when archived', async () => {
    const db = database({
      ...habits({ ...habit, archived_at: READ }),
      workspace_habit_tracker_entries: [
        ...own,
        entry('x', '2026-12-02', 1, 'other'),
      ],
    });
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page: Awaited<ReturnType<typeof listOwnHabitTrackerEntries>> =
        await listOwnHabitTrackerEntries(db, 'ws-1', 'habit-1', 'me', {
          limit: 2,
          after,
        });
      seen.push(...page.entries.map(({ id }) => id));
      after = page.next ?? undefined;
    } while (after);
    expect(seen).toEqual(['b', 'a', 'c', 'd']);
    const some = await listOwnHabitTrackerEntries(db, 'ws-1', 'habit-1', 'me', {
      limit: 9,
      from: '2026-12-02',
      to: '2026-12-02',
    });
    expect(some.entries.map(({ id }) => id)).toEqual(['a', 'c']);
    expect(some.next).toBeNull();
  });

  it('all count, also past the most rows of one answer', async () => {
    const db = database({
      ...habits(habit),
      workspace_habit_tracker_entries: Array.from({ length: 2500 }, (_, n) =>
        entry(`e${n}`, '2026-12-02')
      ),
    });
    const list = await listHabitTrackerCards(db, 'ws-1', 'me', 'self');
    expect(list.trackers[0]?.current_member?.entry_count).toBe(2500);
  });

  it('count for the day the person is in', async () => {
    const db = database({
      ...habits(habit),
      workspace_habit_tracker_entries: [entry('a', '2026-12-31', 5)],
    });
    const total = async (today: string) =>
      (await listHabitTrackerCards(db, 'ws-1', 'me', 'self', null, { today }))
        .trackers[0]?.current_member?.current_period_total;
    expect(await total('2026-12-31')).toBe(5);
    expect(await total('2026-12-30')).toBe(0);
  });

  it('count again after an edit that sends only new values', async () => {
    const row = entry('a', '2026-12-02', 2);
    const db = database({
      ...habits(habit),
      workspace_habit_tracker_entries: [row],
    });
    const edit = (change: Parameters<typeof updateHabitTrackerEntry>[5]) =>
      updateHabitTrackerEntry(db, 'ws-1', 'habit-1', 'a', 'me', change);
    await edit({ values: { glasses: 7 } });
    expect(row).toMatchObject({
      primary_value: 7,
      note: 'after lunch',
      occurred_at: '2026-12-02T05:00:00+00:00',
    });
    await edit({ note: 'late' });
    expect(row).toMatchObject({ primary_value: 7, note: 'late' });
    await expect(
      edit({ note: 'old', expected_updated_at: '2026-01-01T00:00:00Z' })
    ).rejects.toMatchObject({ status: 409 });
    expect(row.note).toBe('late');
  });
});
