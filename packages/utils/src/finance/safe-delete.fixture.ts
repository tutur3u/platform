import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

type Row = Record<string, unknown>;
type QueryError = { code?: string; message: string };
type Result = { data: Row[] | null; error: QueryError | null };
type Query = Promise<Result> & {
  delete: () => Query;
  eq: (path: string, value: unknown) => Query;
  gt: (path: string, value: string) => Query;
  in: (path: string, values: unknown[]) => Query;
  limit: (count: number) => Promise<Result>;
  maybeSingle: () => Promise<{ data: Row | null; error: QueryError | null }>;
  neq: (path: string, value: unknown) => Query;
  not: (path: string, operator: 'is', value: null) => Query;
  or: (filters: string) => Query;
  order: (path: string) => Query;
  select: (columns: string) => Query;
  single: Query['maybeSingle'];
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
  const rpcCalls: Array<[name: string, args: Record<string, unknown>]> = [];

  function from(table: string): Query {
    const filters: Array<(row: Row) => boolean> = [];
    let operation = 'select';
    let returnsRows = false;
    let orderBy: string | undefined;

    const run = (): Result => {
      const error = errors[`${operation} ${table}`];
      if (error) return { data: null, error };
      const rows = (tables[table] ?? []).filter((row) =>
        filters.every((matches) => matches(row))
      );
      if (operation === 'select') {
        const key = orderBy;
        if (key)
          rows.sort((a, b) =>
            String(read(a, key)) < String(read(b, key)) ? -1 : 1
          );
        return { data: rows, error: null };
      }

      tables[table] = (tables[table] ?? []).filter(
        (row) => !rows.includes(row)
      );
      deleted.push(...rows.map((row) => `${table}:${row.id}`));
      return { data: returnsRows ? rows : null, error: null };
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
      in: (path: string, values: unknown[]) => {
        filters.push((row) => values.includes(read(row, path)));
        return query;
      },
      gt: (path: string, value: string) => {
        filters.push((row) => String(read(row, path)) > value);
        return query;
      },
      limit: async (count: number) => {
        const { data, error } = run();
        return { data: data?.slice(0, count) ?? null, error };
      },
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: data?.[0] ?? null, error };
      },
      neq: (path: string, value: unknown) => {
        filters.push((row) => read(row, path) !== value);
        return query;
      },
      not: (path: string) => {
        filters.push((row) => (read(row, path) ?? null) !== null);
        return query;
      },
      or: (either: string) => {
        const pairs = either.split(',').map((filter) => filter.split('.eq.'));
        filters.push((row) =>
          pairs.some(([path = '', value]) => read(row, path) === value)
        );
        return query;
      },
      order: (path: string) => {
        orderBy = path;
        return query;
      },
      select: () => {
        returnsRows = operation === 'delete';
        return query;
      },
      single: () => query.maybeSingle(),
    });
    return query;
  }

  /** Stands in for the function that deletes a contact. */
  const rpc = async (name: string, args: Record<string, unknown>) => {
    rpcCalls.push([name, args]);
    const error = errors[`rpc ${name}`];
    if (error) return { data: null, error };
    return from('workspace_users')
      .delete()
      .eq('id', args.p_user_id)
      .eq('ws_id', args.p_ws_id);
  };

  /**
   * Without the database function, callers delete the rows directly. No row
   * here belongs to a certificate.
   */
  const privateRpc = async (name: string) => ({
    data: null,
    error:
      errors[`rpc ${name}`] ??
      (name === 'lookup_finance_instrument_transaction_link'
        ? null
        : { code: 'PGRST202', message: `${name} not found` }),
  });

  const client = { from, rpc, schema: () => ({ from, rpc: privateRpc }) };
  return {
    client: client as unknown as TypedSupabaseClient,
    deleted,
    rpcCalls,
  };
}

export const transferBetween = (fromWallet: string, toWallet: string) => ({
  from_side: { wallet_id: fromWallet },
  to_side: { wallet_id: toWallet },
});
