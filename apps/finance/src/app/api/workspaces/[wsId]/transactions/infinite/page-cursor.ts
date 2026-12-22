import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';
import { z } from 'zod';

type ListFunction =
  Database['public']['Functions']['get_wallet_transactions_with_permissions'];
type TransactionRow = ListFunction['Returns'][number];

type TransactionCursor = { takenAt: string; createdAt: string; id?: string };

type PageFilters = Pick<
  ListFunction['Args'],
  | 'p_category_ids'
  | 'p_creator_ids'
  | 'p_end_date'
  | 'p_limit'
  | 'p_search_query'
  | 'p_start_date'
  | 'p_tag_ids'
  | 'p_transaction_type'
  | 'p_user_id'
  | 'p_wallet_ids'
  | 'p_ws_id'
>;

type PageClient = {
  schema(schema: 'private'): {
    rpc(
      fn: 'get_wallet_transactions_after',
      args: PageFilters & {
        p_cursor_created_at: string;
        p_cursor_id: string;
        p_cursor_taken_at: string;
      }
    ): PromiseLike<{
      data: TransactionRow[] | null;
      error: { code?: string; message?: string } | null;
    }>;
  };
};

const isDate = (value: string) => !Number.isNaN(new Date(value).getTime());

/** The place of a row in the list. Imports share both times, so the id counts. */
export function formatTransactionCursor(
  row: Pick<TransactionRow, 'created_at' | 'id' | 'taken_at'>
) {
  return `${row.taken_at}_${row.created_at}_${row.id}`;
}

/** Reads a cursor. One without an id comes from a page loaded earlier. */
export function parseTransactionCursor(
  cursor: string
): TransactionCursor | null {
  const [takenAt, createdAt, id, ...rest] = cursor.trim().split('_');
  if (!takenAt || !createdAt || rest.length > 0) return null;
  if (!isDate(takenAt) || !isDate(createdAt)) return null;
  if (id !== undefined && !z.guid().safeParse(id).success) return null;
  return { takenAt, createdAt, id };
}

/**
 * The page after a row. Returns null while the database does not have the
 * function yet, so the caller can use the list function.
 */
export async function loadTransactionsAfter(
  sbAdmin: TypedSupabaseClient,
  filters: PageFilters,
  after: Required<TransactionCursor>
) {
  const result = await (sbAdmin as unknown as PageClient)
    .schema('private')
    .rpc('get_wallet_transactions_after', {
      ...filters,
      p_cursor_created_at: after.createdAt,
      p_cursor_id: after.id,
      p_cursor_taken_at: after.takenAt,
    });
  return result.error?.code === 'PGRST202' ? null : result;
}
