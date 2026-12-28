import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/** The removed-column table, feedback and progress RPC ship in one transaction. */
export async function markingReady(db: TypedSupabaseClient) {
  const { error } = await db
    .schema('private')
    .from('removed_user_group_metrics')
    .select('id')
    .limit(0);
  if (!error) return true;
  if (['PGRST205', '42P01'].includes(error.code)) return false;
  throw error;
}
