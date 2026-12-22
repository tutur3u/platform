import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import { getPrivateFormsClient } from './client';

const PAGE_SIZE = 1000;
/** Keeps an `in` filter of UUIDs well inside URL length limits. */
const ID_CHUNK_SIZE = 100;
const MAX_PARALLEL_CHUNKS = 5;

interface RowPage {
  data: unknown;
  error: { message: string } | null;
  count?: number | null;
}

/**
 * Reads every row of a query. The API silently truncates a result at its own
 * row limit, so progress follows the rows received and the exact count rather
 * than the page size asked for. The query must have a unique order.
 */
export async function fetchAllRows<T>(
  readPage: (from: number, to: number) => PromiseLike<RowPage>
): Promise<T[]> {
  const rows: T[] = [];

  while (true) {
    const { data, error, count } = await readPage(
      rows.length,
      rows.length + PAGE_SIZE - 1
    );
    if (error) throw new Error(error.message);

    const batch = (data ?? []) as T[];
    rows.push(...batch);

    if (count != null && rows.length >= count) return rows;
    if (batch.length === 0) {
      if (count != null) throw new Error('Rows changed while being read');
      return rows;
    }
  }
}

export async function fetchAllRowsByIds<T>(
  ids: readonly string[],
  readPage: (chunk: string[], from: number, to: number) => PromiseLike<RowPage>
): Promise<T[]> {
  const chunks: string[][] = [];
  for (let index = 0; index < ids.length; index += ID_CHUNK_SIZE) {
    chunks.push(ids.slice(index, index + ID_CHUNK_SIZE));
  }

  const rows: T[] = [];
  for (let index = 0; index < chunks.length; index += MAX_PARALLEL_CHUNKS) {
    const batches = await Promise.all(
      chunks
        .slice(index, index + MAX_PARALLEL_CHUNKS)
        .map((chunk) =>
          fetchAllRows<T>((from, to) => readPage(chunk, from, to))
        )
    );
    for (const batch of batches) {
      for (const row of batch) rows.push(row);
    }
  }
  return rows;
}

export async function fetchMatchedResponseIds(
  supabase: SupabaseClient<Database>,
  formId: string,
  query: string | null
): Promise<string[]> {
  const client = getPrivateFormsClient(supabase) as unknown as {
    rpc: (
      name: string,
      args: Record<string, unknown>,
      options: { count: 'exact' }
    ) => {
      order: (column: string) => {
        range: (from: number, to: number) => PromiseLike<RowPage>;
      };
    };
  };
  const rows = await fetchAllRows<{ response_id: string }>((from, to) =>
    client
      .rpc(
        'get_form_matched_response_ids',
        { p_form_id: formId, p_query: query },
        { count: 'exact' }
      )
      .order('response_id')
      .range(from, to)
  );

  return [...new Set(rows.map((row) => row.response_id))];
}
