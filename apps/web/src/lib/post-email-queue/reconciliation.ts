import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import {
  POST_EMAIL_QUEUE_TABLE,
  POST_EMAIL_RECONCILIATION_REQUIRED,
} from './constants';

export async function cleanupStaleProcessingRows(
  sbAdmin: TypedSupabaseClient,
  { maxAgeMinutes = 10 }: { maxAgeMinutes?: number } = {}
): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeMinutes * 60 * 1000).toISOString();
  const { data, error } = await sbAdmin
    .from(POST_EMAIL_QUEUE_TABLE)
    .update({
      status: 'skipped',
      last_error: POST_EMAIL_RECONCILIATION_REQUIRED,
    })
    .eq('status', 'processing')
    .lt('last_attempt_at', cutoff)
    .select('id');
  if (error) throw error;
  return data?.length ?? 0;
}
