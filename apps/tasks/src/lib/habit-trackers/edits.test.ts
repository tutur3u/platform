import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { HabitTrackerInput } from '@tuturuuu/types/primitives/HabitTracker';
import { describe, expect, it } from 'vitest';
import {
  listOwnHabitTrackerEntries,
  restoreHabitTracker,
  updateHabitTracker,
  updateHabitTrackerEntry,
} from './edits';
import { getHabitTrackerDetail, listHabitTrackerCards } from './service';
import { createHabitTracker } from './writes';

type Row = Record<string, unknown>;
type SupabaseTables = TypedSupabaseClient;
type Failure = { code: string; message?: string };

/** The tables in memory, with the filters that this code uses. */
class Query {
  private tests: ((row: Row) => boolean)[] = [];
  private keys: { key: string; up: boolean }[] = [];
  private span: [number, number] = [0, 999];
  private changes?: Row;
  private added?: Row;
  private broken = false;

  constructor(
    private rows: Row[],
    private failure?: Failure
  ) {}

  private where(test: (row: Row) => boolean) {
    this.tests.push(test);
    return this;
  }
  select(_columns?: string) {
    return this;
  }
  /** Reads fail too, as from a column that is not there. */
  failing() {
    this.broken = true;
    return this;
  }
  update(changes: Row) {
    this.changes = changes;
    return this;
  }
  insert(row: Row) {
    this.added = row;
    return this;
  }
  eq(key: string, value: unknown) {
    return this.where((row) => row[key] === value);
  }
  is(key: string, value: unknown) {
    return this.where((row) => (row[key] ?? null) === value);
  }
  in(key: string, values: unknown[]) {
    return this.where((row) => values.includes(row[key]));
  }
  gte(key: string, value: string) {
    return this.where((row) => String(row[key]) >= value);
  }
  lte(key: string, value: string) {
    return this.where((row) => String(row[key]) <= value);
  }
  or(text: string) {
    const [, day = '', same, id = ''] =
      /^entry_date\.gt\.(.+),and\(entry_date\.eq\.(.+),id\.gt\.(.+)\)$/.exec(
        text
      ) ?? [];
    expect(same).toBe(day);
    return this.where(
      (row) =>
        String(row.entry_date) > day ||
        (row.entry_date === day && String(row.id) > id)
    );
  }
  order(key: string, { ascending }: { ascending: boolean }) {
    this.keys.push({ key, up: ascending });
    return this;
  }
  limit(count: number) {
    this.span = [0, count - 1];
    return this;
  }
  range(from: number, to: number) {
    this.span = [from, Math.min(to, from + 999)];
    return this;
  }
  private run() {
    const writes = this.changes ?? this.added;
    if ((writes || this.broken) && this.failure) {
      return { data: null, error: this.failure };
    }
    if (this.added) {
      this.rows.push(this.added);
      return { data: [this.added], error: null };
    }
    const found = this.rows.filter((row) =>
      this.tests.every((test) => test(row))
    );
    if (this.changes) {
      for (const row of found) Object.assign(row, this.changes);
    }
    found.sort((left, right) => {
      for (const { key, up } of this.keys) {
        const [a, b] = [String(left[key]), String(right[key])];
        if (a !== b) return a < b === up ? -1 : 1;
      }
      return 0;
    });
    return {
      data: found.slice(this.span[0], this.span[1] + 1),
      error: null,
    };
  }
  async maybeSingle() {
    const { data, error } = this.run();
    return { data: data?.[0] ?? null, error };
  }
  async single() {
    const { data, error } = this.run();
    if (error) return { data: null, error };
    return data?.length === 1
      ? { data: data[0], error: null }
      : { data: null, error: { code: 'PGRST116' } };
  }
  // biome-ignore lint/suspicious/noThenProperty: a query can be awaited
  then<T>(done: (answer: ReturnType<Query['run']>) => T) {
    return Promise.resolve(this.run()).then(done);
  }
}

function database(tables: Record<string, Row[]>, failure?: Failure) {
  return {
    from: (table: string) => new Query(tables[table] ?? [], failure),
    rpc: async () => ({ data: [], error: null }),
  } as unknown as TypedSupabaseClient;
}

const READ = '2026-12-30T05:00:00.123456+00:00';
const habit = {
  id: 'habit-1',
  ws_id: 'ws-1',
  name: 'Water',
  color: 'BLUE',
  icon: 'Droplets',
  tracking_mode: 'event_log',
  target_period: 'daily',
  target_operator: 'gte',
  target_value: 2,
  primary_metric_key: 'glasses',
  aggregation_strategy: 'sum',
  input_schema: [{ key: 'glasses', label: 'Glasses', type: 'number' }],
  quick_add_values: [1],
  start_date: '2026-12-01',
  composer_config: {},
  is_active: true,
  archived_at: null,
  created_at: READ,
  updated_at: READ,
};
const plan = {
  is_private: false,
  rest_days: [],
  weekly_days: null,
  plan_history: {},
};
const entry = (id: string, day: string, amount = 1, user = 'me') => ({
  id,
  ws_id: 'ws-1',
  tracker_id: 'habit-1',
  user_id: user,
  entry_kind: 'event_log',
  entry_date: day,
  occurred_at: `${day}T05:00:00+00:00`,
  values: { glasses: amount },
  primary_value: amount,
  note: 'after lunch',
  tags: [],
  created_at: READ,
  updated_at: READ,
});
const habits = (...rows: Row[]) => ({ workspace_habit_trackers: rows });
const input: HabitTrackerInput = {
  name: 'Water',
  color: 'BLUE',
  icon: 'Droplets',
  tracking_mode: 'event_log',
  target_period: 'daily',
  target_operator: 'gte',
  target_value: 2,
  primary_metric_key: 'glasses',
  aggregation_strategy: 'sum',
  input_schema: [{ key: 'glasses', label: 'Glasses', type: 'number' }],
};

describe('editing a habit', () => {
  it('writes only what the request names', async () => {
    const row: Row = { ...habit, ...plan, rest_days: [0], name: 'Water' };
    const saved = await updateHabitTracker(
      database(habits(row)),
      'ws-1',
      'habit-1',
      { target_value: 3 }
    );
    expect(saved).toMatchObject({ target_value: 3, rest_days: [0] });
    expect(row).toEqual({
      ...habit,
      ...plan,
      rest_days: [0],
      target_value: 3,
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
    await updateHabitTracker(db, 'ws-1', 'habit-1', { weekly_days: 3 });
    await updateHabitTracker(db, 'ws-1', 'habit-1', { rest_days: [6, 0, 6] });
    expect(row).toMatchObject({ rest_days: [0, 6], weekly_days: 3 });
    await updateHabitTracker(db, 'ws-1', 'habit-1', { weekly_days: null });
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
