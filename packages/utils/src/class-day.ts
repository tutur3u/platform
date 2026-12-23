const DEFAULT_CLASS_TIMEZONE = 'Asia/Ho_Chi_Minh';
const ZONE_NAME = /^(UTC|[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+)$/;
const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The workspace's time zone, or Vietnam time when none is chosen. */
export function resolveClassTimezone(timezone: string | null | undefined) {
  if (!timezone || !ZONE_NAME.test(timezone)) return DEFAULT_CLASS_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    return DEFAULT_CLASS_TIMEZONE;
  }
}

/**
 * The calendar day ('YYYY-MM-DD') of a class's saved start or end date.
 *
 * The web form saves local midnight, which in Vietnam is the day before in UTC.
 * Teach and the phone app save the day itself at 00:00 UTC. The pending tuition
 * SQL function (get_pending_invoices_base_guarded) follows the same rule.
 */
export function classDay(
  value: string | null | undefined,
  workspaceTimezone: string | null | undefined
): string | null {
  if (!value) return null;
  if (PLAIN_DAY.test(value)) return value;
  // Older browsers need the 'T' and a full offset in database timestamps.
  const date = new Date(
    value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')
  );
  if (Number.isNaN(date.getTime())) return null;
  if (date.getTime() % 86_400_000 === 0) return date.toISOString().slice(0, 10);
  return workspaceDay(date, workspaceTimezone);
}

/** The calendar day ('YYYY-MM-DD') of a moment, such as a student joining. */
export function workspaceDay(
  date: Date,
  workspaceTimezone: string | null | undefined
): string {
  return new Intl.DateTimeFormat('sv-SE', {
    day: '2-digit',
    month: '2-digit',
    timeZone: resolveClassTimezone(workspaceTimezone),
    year: 'numeric',
  }).format(date);
}
