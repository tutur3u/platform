import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

type Row = Record<string, unknown>;
type QueryError = { code?: string; message: string };
type Result = { data: Row[] | null; error: QueryError | null };
type Query = Promise<Result> & {
  delete: () => Query;
  eq: (path: string, value: unknown) => Query;
  limit: (count: number) => Promise<Result>;
  maybeSingle: () => Promise<{ data: Row | null; error: QueryError | null }>;
  neq: (path: string, value: unknown) => Query;
  select: (columns: string) => Query;
};

function read(row: Row, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((value, key) => (value as Row | undefined)?.[key], row);
}

/**
 * In-memory client for the delete rules. It applies the filters it is given,
 * so a test fails when a check asks the wrong question.
 */
export function createDeleteClient(
  tables: Record<string, Row[]>,
  errors: Record<string, QueryError> = {}
) {
  const deleted: string[] = [];

  function from(table: string): Query {
    const filters: Array<(row: Row) => boolean> = [];
    let operation = 'select';

    const run = (): Result => {
      const error = errors[`${operation} ${table}`];
      if (error) return { data: null, error };
      const rows = (tables[table] ?? []).filter((row) =>
        filters.every((matches) => matches(row))
      );
      if (operation === 'select') return { data: rows, error: null };

      tables[table] = (tables[table] ?? []).filter(
        (row) => !rows.includes(row)
      );
      deleted.push(...rows.map((row) => `${table}:${row.id}`));
      return { data: null, error: null };
    };

    // Runs after the synchronous calls below have set the filters.
    const query: Query = Object.assign(Promise.resolve().then(run), {
      delete: () => {
        operation = 'delete';
        return query;
      },
      eq: (path: string, value: unknown) => {
        filters.push((row) => read(row, path) === value);
        return query;
      },
      limit: async () => run(),
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: data?.[0] ?? null, error };
      },
      neq: (path: string, value: unknown) => {
        filters.push((row) => read(row, path) !== value);
        return query;
      },
      select: () => query,
    });
    return query;
  }

  const client = { from, schema: () => ({ from }) };
  return { client: client as unknown as TypedSupabaseClient, deleted };
}

export const transferBetween = (fromWallet: string, toWallet: string) => ({
  from_side: { wallet_id: fromWallet },
  to_side: { wallet_id: toWallet },
});
