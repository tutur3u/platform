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

/** Today as YYYY-MM-DD in the given time zone. */
export function getTodayIn(zone: string) {
  return dayjs().tz(zone).format('YYYY-MM-DD');
}

/**
 * The workspace's saved time zone. Without a usable one it is Vietnam's, where
 * class sessions are scheduled by default.
 */
export async function getWorkspaceTimezone(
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
  return saved && saved !== 'auto' && isValidTimezone(saved)
    ? saved
    : DEFAULT_TIMEZONE;
}

/** Today as YYYY-MM-DD in the workspace's time zone. */
export async function getWorkspaceToday(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  return getTodayIn(await getWorkspaceTimezone(sbAdmin, wsId));
}
