/**
 * In-memory stand-in for a service-role Supabase client: no RLS, every row of
 * every workspace is visible unless the query filters it out. Supports the
 * PostgREST subset the schedulers and schedule routes use, including filters
 * on `!inner` embedded tables. Column lists are ignored: reads return whole
 * rows.
 */

type Row = Record<string, any>;
type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is';
type Filter = { op: FilterOp; col: string; val: any };

export type QueryLogEntry = {
  table: string;
  action: 'select' | 'delete' | 'insert' | 'update';
  filters: Filter[];
  rows: Row[];
};

export type FakeStoreSeed = {
  tasks?: Row[];
  events?: Row[];
  links?: Row[];
  habitLinks?: Row[];
  habits?: Row[];
  settings?: Row[];
  workspaces?: Row[];
};

function readPath(row: Row, col: string) {
  return col.split('.').reduce<any>((value, key) => value?.[key], row);
}

function matches(row: Row, filter: Filter) {
  const value = readPath(row, filter.col);
  switch (filter.op) {
    case 'eq':
      return value === filter.val;
    case 'neq':
      return value !== filter.val;
    case 'gt':
      return value > filter.val;
    case 'gte':
      return value >= filter.val;
    case 'lt':
      return value < filter.val;
    case 'lte':
      return value <= filter.val;
    case 'in':
      return (filter.val as unknown[]).includes(value);
    case 'is':
      return (value ?? null) === filter.val;
  }
}

const LINK_TABLES = new Set(['task_calendar_events', 'habit_calendar_events']);

export function createFakeSchedulerStore(seed: FakeStoreSeed) {
  const tables: Record<string, Row[]> = {
    tasks: [...(seed.tasks ?? [])],
    workspace_calendar_events: [...(seed.events ?? [])],
    task_calendar_events: [...(seed.links ?? [])],
    habit_calendar_events: [...(seed.habitLinks ?? [])],
    workspace_habits: [...(seed.habits ?? [])],
    task_user_scheduling_settings: [...(seed.settings ?? [])],
    workspaces: [...(seed.workspaces ?? [])],
  };
  const table = (name: string) => (tables[name] ??= []);
  const log: QueryLogEntry[] = [];
  let nextId = 1;

  function sourceRows(name: string): Row[] {
    if (name === 'task_user_scheduling_settings') {
      return table(name).flatMap((row) => {
        const task = table('tasks').find((t) => t.id === row.task_id);
        return task ? [{ ...row, tasks: task }] : [];
      });
    }
    if (!LINK_TABLES.has(name)) return table(name);
    // Embeds are `!inner`: links without a joined event drop out.
    return table(name).flatMap((link) => {
      const event = table('workspace_calendar_events').find(
        (candidate) => candidate.id === link.event_id
      );
      const task = table('tasks').find((t) => t.id === link.task_id);
      return event
        ? [{ ...link, workspace_calendar_events: event, tasks: task }]
        : [];
    });
  }

  function from(name: string) {
    const filters: Filter[] = [];
    let action: QueryLogEntry['action'] = 'select';
    let payload: Row | null = null;

    const run = () => {
      if (action === 'insert') {
        log.push({ table: name, action, filters, rows: [payload!] });
        return { data: payload, error: null };
      }
      const rows = sourceRows(name).filter((row) =>
        filters.every((filter) => matches(row, filter))
      );
      log.push({ table: name, action, filters, rows });
      if (action === 'update') {
        const ids = new Set(rows.map((row) => row.id));
        for (const row of table(name)) {
          if (ids.has(row.id)) Object.assign(row, payload);
        }
        return { data: null, error: null };
      }
      if (action === 'delete') {
        const ids = new Set(rows.map((row) => row.id));
        tables[name] = table(name).filter((row) => !ids.has(row.id));
        if (name === 'workspace_calendar_events') {
          for (const linkTable of LINK_TABLES) {
            tables[linkTable] = table(linkTable).filter(
              (link) => !ids.has(link.event_id)
            );
          }
        }
        return { data: null, error: null };
      }
      return { data: rows, error: null };
    };

    const first = () => {
      const result = run();
      const data = Array.isArray(result.data) ? result.data[0] : result.data;
      return data ?? null;
    };

    const builder: any = {
      select: () => builder,
      limit: () => builder,
      order: () => builder,
      range: () => builder,
      delete: () => {
        action = 'delete';
        return builder;
      },
      update: (row: Row) => {
        action = 'update';
        payload = row;
        return builder;
      },
      insert: (row: Row) => {
        action = 'insert';
        payload = { id: row.id ?? `inserted-${nextId++}`, ...row };
        table(name).push(payload);
        return builder;
      },
      single: async () => {
        const data = first();
        return { data, error: data ? null : { message: 'none' } };
      },
      maybeSingle: async () => ({ data: first(), error: null }),
      then: (
        resolve: (value: unknown) => unknown,
        reject?: (e: unknown) => unknown
      ) => Promise.resolve().then(run).then(resolve, reject),
    };
    for (const op of [
      'eq',
      'neq',
      'gt',
      'gte',
      'lt',
      'lte',
      'in',
      'is',
    ] as const) {
      builder[op] = (col: string, val: unknown) => {
        filters.push({ op, col, val });
        return builder;
      };
    }
    return builder;
  }

  return {
    client: { from } as any,
    log,
    events: () => table('workspace_calendar_events'),
  };
}

export type FakeSchedulerStore = ReturnType<typeof createFakeSchedulerStore>;

/** Every workspace any read, update or delete touched, across the whole log. */
export function touchedEventWorkspaces(store: FakeSchedulerStore) {
  return new Set(
    store.log
      .filter(
        (entry) =>
          entry.action !== 'insert' &&
          (entry.table === 'workspace_calendar_events' ||
            LINK_TABLES.has(entry.table))
      )
      .flatMap((entry) => entry.rows)
      .map((row) => row.workspace_calendar_events?.ws_id ?? row.ws_id)
      .filter(Boolean)
  );
}

export function eventWrites(
  store: FakeSchedulerStore,
  action: 'delete' | 'update'
) {
  return store.log.filter(
    (entry) =>
      entry.table === 'workspace_calendar_events' && entry.action === action
  );
}

export function eventDeletes(store: FakeSchedulerStore) {
  return eventWrites(store, 'delete');
}

export function linkReads(
  store: FakeSchedulerStore,
  linkTable = 'task_calendar_events'
) {
  return store.log.filter(
    (entry) => entry.table === linkTable && entry.action === 'select'
  );
}

export function hasFilter(entry: QueryLogEntry, col: string, val: unknown) {
  return entry.filters.some(
    (filter) => filter.op === 'eq' && filter.col === col && filter.val === val
  );
}
