import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';
import { v5 as uuidv5 } from 'uuid';

type BoardInsert = Database['public']['Tables']['workspace_boards']['Insert'];
type BoardRow = Database['public']['Tables']['workspace_boards']['Row'];

/**
 * Fixed namespace for entry-board ids. Changing it lets a retry that crosses a
 * deploy create a second entry board.
 */
const ENTRY_TASK_BOARD_NAMESPACE = '0f3c8f4e-5d1a-4b7e-9c2a-6e8d1f4b3a70';

/** Archived or deleted entry boards a workspace may cycle through. */
const MAX_ENTRY_BOARD_GENERATIONS = 8;

/** The entry board id that follows `seed` (the workspace id, then each prior entry board id). */
export function entryTaskBoardId(seed: string) {
  return uuidv5(seed, ENTRY_TASK_BOARD_NAMESPACE);
}

/**
 * Creates the workspace's automatic entry board idempotently. Its id derives
 * from the workspace id alone, never the locale or name, so concurrent or
 * retried provisioning inserts at most one board: a conflicting insert waits
 * for the first and does nothing, and the existing row is read back. When that
 * board was later archived or deleted, the next id derives from it, so every
 * retry still agrees on one board.
 *
 * Returns null when a derived id belongs to another workspace; the caller then
 * creates an ordinary board. A name conflict is raised as the insert error.
 */
export async function provisionEntryTaskBoard(
  sbAdmin: TypedSupabaseClient,
  payload: BoardInsert & { ws_id: string }
): Promise<{ board: BoardRow; created: boolean } | null> {
  let seed = payload.ws_id;
  for (
    let generation = 0;
    generation < MAX_ENTRY_BOARD_GENERATIONS;
    generation++
  ) {
    const id = entryTaskBoardId(seed);
    const { data: inserted, error } = await sbAdmin
      .from('workspace_boards')
      .upsert({ ...payload, id }, { onConflict: 'id', ignoreDuplicates: true })
      .select('*');
    if (error) throw error;
    if (inserted?.[0]) return { board: inserted[0], created: true };

    const { data: existing, error: readError } = await sbAdmin
      .from('workspace_boards')
      .select('*')
      .eq('id', id)
      .eq('ws_id', payload.ws_id)
      .maybeSingle();
    if (readError) throw readError;
    if (!existing) return null;
    if (!existing.archived_at && !existing.deleted_at) {
      return { board: existing, created: false };
    }
    seed = id;
  }
  return null;
}
