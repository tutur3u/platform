/**
 * In-memory stand-in for a service-role Supabase client: no RLS, every row of
 * every workspace is visible unless the query filters it out. Supports the
 * PostgREST subset the task scheduler and schedule routes use, including
 * filters on `!inner` embedded tables. Column lists are ignored: reads return
 * whole rows.
 */

type Row = Record<string, any>;
type Filter = { op: 'eq' | 'neq' | 'gt' | 'lt' | 'in'; col: string; val: any };

export type QueryLogEntry = {
  table: string;
  action: 'select' | 'delete' | 'insert';
  filters: Filter[];
  rows: Row[];
};

export type FakeStoreSeed = {
  tasks?: Row[];
  events?: Row[];
  links?: Row[];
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
    case 'lt':
      return value < filter.val;
    case 'in':
      return (filter.val as unknown[]).includes(value);
  }
}

export function createFakeSchedulerStore(seed: FakeStoreSeed) {
  const tables: Record<string, Row[]> = {
    tasks: [...(seed.tasks ?? [])],
    workspace_calendar_events: [...(seed.events ?? [])],
    task_calendar_events: [...(seed.links ?? [])],
    task_user_scheduling_settings: [...(seed.settings ?? [])],
    workspace_calendar_hour_settings: [],
    workspaces: [...(seed.workspaces ?? [])],
  };
  const log: QueryLogEntry[] = [];
  let nextId = 1;

  function sourceRows(table: string): Row[] {
    if (table !== 'task_calendar_events') return tables[table] ?? [];
    // Both embeds are `!inner`: links without a joined row drop out.
    return tables.task_calendar_events!.flatMap((link) => {
      const event = tables.workspace_calendar_events!.find(
        (candidate) => candidate.id === link.event_id
      );
      const task = tables.tasks!.find(
        (candidate) => candidate.id === link.task_id
      );
      return event
        ? [{ ...link, workspace_calendar_events: event, tasks: task }]
        : [];
    });
  }

  function from(table: string) {
    const filters: Filter[] = [];
    let action: QueryLogEntry['action'] = 'select';
    let inserted: Row | null = null;

    const run = () => {
      if (action === 'insert') {
        log.push({ table, action, filters, rows: [inserted!] });
        return { data: inserted, error: null };
      }
      const rows = sourceRows(table).filter((row) =>
        filters.every((filter) => matches(row, filter))
      );
      log.push({ table, action, filters, rows });
      if (action === 'delete') {
        const ids = new Set(rows.map((row) => row.id));
        tables[table] = tables[table]!.filter((row) => !ids.has(row.id));
        if (table === 'workspace_calendar_events') {
          tables.task_calendar_events = tables.task_calendar_events!.filter(
            (link) => !ids.has(link.event_id)
          );
        }
        return { data: null, error: null };
      }
      return { data: rows, error: null };
    };

    const builder: any = {
      select: () => builder,
      limit: () => builder,
      delete: () => {
        action = 'delete';
        return builder;
      },
      insert: (row: Row) => {
        action = 'insert';
        inserted = { id: row.id ?? `inserted-${nextId++}`, ...row };
        tables[table]!.push(inserted);
        return builder;
      },
      single: async () => {
        const result = run();
        const data = Array.isArray(result.data) ? result.data[0] : result.data;
        return { data: data ?? null, error: data ? null : { message: 'none' } };
      },
      maybeSingle: async () => {
        const result = run();
        const data = Array.isArray(result.data) ? result.data[0] : result.data;
        return { data: data ?? null, error: null };
      },
      then: (
        resolve: (value: unknown) => unknown,
        reject?: (e: unknown) => unknown
      ) => Promise.resolve().then(run).then(resolve, reject),
    };
    for (const op of ['eq', 'neq', 'gt', 'lt', 'in'] as const) {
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
    events: () => tables.workspace_calendar_events!,
  };
}

export type FakeSchedulerStore = ReturnType<typeof createFakeSchedulerStore>;

/** Every row any read or delete touched, across the whole log. */
export function touchedEventWorkspaces(store: FakeSchedulerStore) {
  return new Set(
    store.log
      .filter((entry) => entry.action !== 'insert')
      .flatMap((entry) => entry.rows)
      .map((row) => row.workspace_calendar_events?.ws_id ?? row.ws_id)
      .filter(Boolean)
  );
}

export function eventDeletes(store: FakeSchedulerStore) {
  return store.log.filter(
    (entry) =>
      entry.table === 'workspace_calendar_events' && entry.action === 'delete'
  );
}

export function linkReads(store: FakeSchedulerStore) {
  return store.log.filter(
    (entry) =>
      entry.table === 'task_calendar_events' && entry.action === 'select'
  );
}

export function hasFilter(entry: QueryLogEntry, col: string, val: unknown) {
  return entry.filters.some(
    (filter) => filter.op === 'eq' && filter.col === col && filter.val === val
  );
}
