import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isValidTimezone } from '@tuturuuu/utils/timezone';
import { zonedWallClockToUtcMs } from '@tuturuuu/utils/topic-announcement-deadline';

const DEFAULT_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Returns the saved zone, or Vietnam's when none or no usable one is saved. */
export function resolveAttemptTimeZone(saved: string | null | undefined) {
  return saved && saved !== 'auto' && isValidTimezone(saved)
    ? saved
    : DEFAULT_TIME_ZONE;
}

export async function getAttemptTimeZone(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  const { data, error } = await sbAdmin
    .from('workspaces')
    .select('timezone')
    .eq('id', wsId)
    .maybeSingle();
  if (error) throw error;
  return resolveAttemptTimeZone(data?.timezone);
}

export function formatAttemptTime(
  value: string,
  locale: string,
  timeZone: string
) {
  return new Date(value).toLocaleString(locale, { timeZone });
}

function startOfDay(date: string, timeZone: string) {
  const start = zonedWallClockToUtcMs({ date, time: '00:00', timeZone });
  return start === null ? undefined : new Date(start).toISOString();
}

/**
 * Turns two chosen days (YYYY-MM-DD) into the start of the first day and the
 * start of the day after the last one. A missing or invalid day has no limit.
 */
export function getAttemptDateRange(
  { dateFrom, dateTo }: { dateFrom?: unknown; dateTo?: unknown },
  timeZone: string
): { before?: string; from?: string } {
  const from =
    typeof dateFrom === 'string' ? startOfDay(dateFrom, timeZone) : undefined;
  if (typeof dateTo !== 'string' || !startOfDay(dateTo, timeZone)) {
    return { from };
  }

  const nextDay = new Date(Date.parse(dateTo.trim()) + DAY_MS)
    .toISOString()
    .slice(0, 10);
  return { before: startOfDay(nextDay, timeZone), from };
}
