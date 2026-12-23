import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { getBrowserTimezone, isValidTimezone } from '@tuturuuu/utils/timezone';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);
dayjs.extend(timezone);

const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

/** Today as YYYY-MM-DD on the viewer's own clock. */
export function getBrowserToday() {
  return dayjs().tz(getBrowserTimezone()).format('YYYY-MM-DD');
}

/**
 * Today as YYYY-MM-DD in the workspace's saved time zone. Without a usable
 * zone it is the day in Vietnam, where class sessions are scheduled by default.
 */
export async function getWorkspaceToday(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  const { data, error } = await sbAdmin
    .from('workspaces')
    .select('timezone')
    .eq('id', wsId)
    .maybeSingle();
  if (error) console.error('Error loading workspace time zone:', error);

  const saved = data?.timezone;
  const zone =
    saved && saved !== 'auto' && isValidTimezone(saved)
      ? saved
      : DEFAULT_TIMEZONE;
  return dayjs().tz(zone).format('YYYY-MM-DD');
}
