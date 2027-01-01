import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { HabitTrackerInput } from '@tuturuuu/types/primitives/HabitTracker';
import { expect } from 'vitest';

export type Row = Record<string, unknown>;
export type SupabaseTables = TypedSupabaseClient;
export type Failure = { code: string; message?: string };

/** The tables in memory, with the filters that this code uses. */
export class Query {
  private tests: ((row: Row) => boolean)[] = [];
  private keys: { key: string; up: boolean }[] = [];
  private span: [number, number] = [0, 999];
  private changes?: Row;
  private added?: Row;
  private broken = false;
  private removes = false;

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
  delete() {
    this.removes = true;
    return this;
  }
  match(values: Row) {
    return this.where((row) =>
      Object.entries(values).every(([key, value]) => row[key] === value)
    );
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
    if (this.removes) {
      for (const row of found) this.rows.splice(this.rows.indexOf(row), 1);
    }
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

export function database(tables: Record<string, Row[]>, failure?: Failure) {
  return {
    from: (table: string) => new Query(tables[table] ?? [], failure),
    rpc: async () => ({ data: [], error: null }),
  } as unknown as TypedSupabaseClient;
}

export const READ = '2026-12-30T05:00:00.123456+00:00';
export const habit = {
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
export const plan = {
  is_private: false,
  rest_days: [],
  weekly_days: null,
  plan_history: {},
};
export const entry = (id: string, day: string, amount = 1, user = 'me') => ({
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
export const habits = (...rows: Row[]) => ({ workspace_habit_trackers: rows });
export const input: HabitTrackerInput = {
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
