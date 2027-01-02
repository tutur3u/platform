import type {
  ReleaseScheduleRow,
  ReleaseScheduleStatus,
} from '@tuturuuu/internal-api/infrastructure';

export const RELEASE_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export type Rhythm =
  | { kind: 'every_minutes'; minutes: number }
  | { kind: 'hourly'; minute: string }
  | { kind: 'every_hours'; hours: number }
  | { kind: 'per_day'; count: number }
  | { kind: 'daily' }
  | { kind: 'custom'; cron: string };

/** Plain words for the timers in use; anything else shows its cron fields. */
export function rhythmOf(cron: string): Rhythm {
  const custom: Rhythm = { kind: 'custom', cron };
  const [minute, hour, ...days] = cron.trim().split(/\s+/);
  if (!minute || !hour) return custom;
  if (days.length !== 3 || days.some((field) => field !== '*')) return custom;
  if (hour === '*' && /^\d{1,2}(?:,\d{1,2})+$/.test(minute)) {
    const starts = minute.split(',').map(Number);
    const step = 60 / starts.length;
    const even = starts.every(
      (start, index) => start === Number(starts[0]) + index * step
    );
    return even ? { kind: 'every_minutes', minutes: step } : custom;
  }
  if (!/^\d{1,2}$/.test(minute)) return custom;
  if (hour === '*') return { kind: 'hourly', minute: minute.padStart(2, '0') };
  if (/^\d{1,2}$/.test(hour)) return { kind: 'daily' };
  if (/^\d{1,2}(?:,\d{1,2})+$/.test(hour))
    return { kind: 'per_day', count: new Set(hour.split(',')).size };
  const step = Number(/^\*\/(\d{1,2})$/.exec(hour)?.[1]);
  return step > 0 && 24 % step === 0
    ? { kind: 'every_hours', hours: step }
    : custom;
}

/** Whether GitHub or a provider failed to say what happened here. */
export const isUnread = (row: ReleaseScheduleRow) =>
  row.status === 'unknown' ||
  row.reasons.includes('github_unread') ||
  row.reasons.includes('deployments_unread');

export type NextText = 'planned' | 'none' | 'unknown';
export function nextOf(row: ReleaseScheduleRow): NextText {
  if (row.nextAt !== null) return 'planned';
  return row.status === 'unknown' ? 'unknown' : 'none';
}

export interface ScheduleFilters {
  release_app: string | null;
  release_channel: string | null;
  release_status: string | null;
}

export const filterRows = (
  rows: ReleaseScheduleRow[],
  filters: ScheduleFilters
) =>
  rows.filter(
    (row) =>
      (!filters.release_app || row.app === filters.release_app) &&
      (!filters.release_channel || row.channel === filters.release_channel) &&
      (!filters.release_status || row.status === filters.release_status)
  );

const dayIn = (at: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: RELEASE_TIME_ZONE }).format(at);
/** Whether two moments fall on one calendar day in Vietnam. */
export const sameDay = (a: number, b: number) => dayIn(a) === dayIn(b);

export type Tone = 'success' | 'info' | 'warning' | 'danger' | 'muted';
export const SCHEDULE_TONE: Record<ReleaseScheduleStatus, Tone> = {
  on_schedule: 'success',
  running: 'info',
  by_hand: 'info',
  failed: 'danger',
  missed: 'danger',
  late: 'warning',
  blocked: 'warning',
  skipped: 'warning',
  off: 'warning',
  no_timer: 'muted',
  elsewhere: 'muted',
  not_released: 'muted',
  unknown: 'muted',
};
