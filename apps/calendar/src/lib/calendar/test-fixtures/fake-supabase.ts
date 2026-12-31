/**
 * A small in-memory stand-in for the service-role Supabase client, enough
 * for the schedule and event-link routes. Every query is recorded with its
 * filters so tests can assert on the workspace fences of writes.
 *
 * Tasks are stored as `{ id, name, ws_id }`, where `ws_id` is the workspace
 * of the task's board, or null for a task that sits on no board. A select
 * that embeds `task_lists!inner(...)` drops board-less tasks, as PostgREST
 * does. Filters on embedded columns (`a.b`) are ignored; seed rows that
 * already carry the embedded record. An update or delete followed by a select
 * returns the rows it changed.
 */
export type Filter = [op: string, column: string, value: unknown];
export type RecordedQuery = {
  table: string;
  action: 'select' | 'insert' | 'update' | 'delete' | 'upsert';
  values?: unknown;
  columns?: string;
  filters: Filter[];
};

type Row = Record<string, unknown>;

function matches(row: Row, filters: Filter[]) {
  return filters.every(([op, column, value]) => {
    if (op === 'or') {
      return String(value)
        .split(',')
        .some((clause) => {
          const [name = '', test, expected] = clause.split('.');
          return test === 'is'
            ? (row[name] ?? null) === null
            : row[name] === expected;
        });
    }
    if (column.includes('.')) return true;
    if (op === 'eq') return row[column] === value;
    if (op === 'in') return (value as unknown[]).includes(row[column]);
    if (op === 'is') return (row[column] ?? null) === value;
    return true;
  });
}

function shape(table: string, row: Row, columns: string) {
  if (table === 'tasks' && columns.includes('task_lists')) {
    if (!row.ws_id) return null;
    return {
      ...row,
      task_lists: {
        workspace_boards: { id: `board-${row.ws_id}`, ws_id: row.ws_id },
      },
    };
  }
  return row;
}

export function fakeSupabase(
  seed: Record<string, Row[]>,
  options: { rpc?: (fn: string, args: Row) => unknown } = {}
) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(seed).map(([name, rows]) => [
      name,
      rows.map((r) => ({ ...r })),
    ])
  );
  const queries: RecordedQuery[] = [];
  let nextId = 1;

  const from = (table: string) => {
    const query: RecordedQuery = { table, action: 'select', filters: [] };
    queries.push(query);
    const run = () => {
      const rows = (tables[table] ??= []);
      if (query.action === 'insert') {
        const inserted = (
          Array.isArray(query.values) ? query.values : [query.values]
        ).map((values) => ({
          id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
          ...(values as Row),
        }));
        rows.push(...inserted);
        return { data: inserted, error: null };
      }
      if (query.action === 'upsert') return { data: null, error: null };
      const hit = rows.filter((row) => matches(row, query.filters));
      if (query.action === 'delete') {
        tables[table] = rows.filter((row) => !hit.includes(row));
        return { data: query.columns ? hit : null, error: null };
      }
      if (query.action === 'update') {
        for (const row of hit) Object.assign(row, query.values as Row);
        return { data: query.columns ? hit : null, error: null };
      }
      const data = hit
        .map((row) => shape(table, row, query.columns ?? '*'))
        .filter(Boolean);
      return { data, error: null, count: data.length };
    };
    const builder: any = {
      select: (columns = '*') => {
        query.columns = columns;
        return builder;
      },
      insert: (values: unknown) => {
        query.action = 'insert';
        query.values = values;
        return builder;
      },
      upsert: (values: unknown) => {
        query.action = 'upsert';
        query.values = values;
        return builder;
      },
      update: (values: unknown) => {
        query.action = 'update';
        query.values = values;
        return builder;
      },
      delete: () => {
        query.action = 'delete';
        return builder;
      },
      single: async () => {
        const result = run();
        return {
          data: (result.data as Row[] | null)?.[0] ?? null,
          error: null,
        };
      },
      maybeSingle: async () => {
        const result = run();
        return {
          data: (result.data as Row[] | null)?.[0] ?? null,
          error: null,
        };
      },
      then: (resolve: (value: unknown) => unknown, reject?: () => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    for (const op of ['eq', 'in', 'is', 'gt', 'lt', 'gte', 'lte', 'neq']) {
      builder[op] = (column: string, value: unknown) => {
        query.filters.push([op, column, value]);
        return builder;
      };
    }
    builder.or = (expression: string) => {
      query.filters.push(['or', '', expression]);
      return builder;
    };
    for (const op of ['order', 'limit', 'range']) builder[op] = () => builder;
    return builder;
  };

  const rpc = async (fn: string, args: Row) => ({
    data: options.rpc ? options.rpc(fn, args) : null,
    error: null,
  });
  const client = {
    // Every user exists and has no confirmed email.
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { id } },
          error: null,
        }),
      },
    },
    from,
    rpc,
    schema: () => ({ from, rpc }),
  };
  return { client, queries, tables };
}

/** The recorded writes to one table. */
export function writesTo(
  queries: RecordedQuery[],
  table: string,
  action: RecordedQuery['action']
) {
  return queries.filter((q) => q.table === table && q.action === action);
}
