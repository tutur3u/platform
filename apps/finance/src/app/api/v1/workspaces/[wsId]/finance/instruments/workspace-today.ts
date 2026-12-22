import { todayIn } from '@tuturuuu/finance-core/instruments';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isValidTimezone } from '@tuturuuu/utils/timezone';

/** The bank's calendar, for a workspace that has not picked a time zone. */
const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh';

/**
 * Today's date where the workspace is. Days held, and so the rate, change at
 * local midnight, hours before the UTC date does in Vietnam.
 */
export async function workspaceToday(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  now: Date = new Date()
): Promise<string> {
  const { data, error } = await sbAdmin
    .from('workspaces')
    .select('timezone')
    .eq('id', wsId)
    .maybeSingle();
  if (error) {
    console.warn('Workspace time zone unavailable; using the default', {
      code: error.code,
    });
  }
  const zone = data?.timezone?.trim();
  return todayIn(
    zone && zone !== 'auto' && isValidTimezone(zone) ? zone : DEFAULT_TIME_ZONE,
    now
  );
}
