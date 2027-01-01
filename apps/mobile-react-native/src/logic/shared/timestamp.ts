// Parses ISO-8601 and PostgreSQL timestamptz strings without calling Date.parse.

function daysInUtcMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6}))?)?(?:([Zz])|([+-])(\d{2})(?::?(\d{2}))?)?)?$/;

/**
 * Parses a timestamp string in ISO-8601 or PostgreSQL `timestamptz` format into
 * a UTC `Date`, or returns `null` when absent or malformed.
 *
 * Accepts `T`, `t`, or space separators; 0 to 6 fractional digits; `Z`/`z`,
 * two-digit (`+00`), four-digit (`+0700`), and colon (`+07:00`) offsets.
 */
export function parseTimestamp(raw: string | null | undefined): Date | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  const match = TIMESTAMP_PATTERN.exec(trimmed);
  if (match === null) return null;

  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);

  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInUtcMonth(year, month)) return null;

  const rawHour = match[4];
  const rawMinute = match[5];
  if (rawHour === undefined || rawMinute === undefined) {
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  }

  const hour = Number.parseInt(rawHour, 10);
  const minute = Number.parseInt(rawMinute, 10);
  const second = match[6] !== undefined ? Number.parseInt(match[6], 10) : 0;
  const rawFraction = match[7] ?? '';
  const millisecond =
    rawFraction.length === 0
      ? 0
      : Number.parseInt(rawFraction.slice(0, 3).padEnd(3, '0'), 10);

  const isMidnight24 =
    hour === 24 && minute === 0 && second === 0 && millisecond === 0;
  if (!isMidnight24 && (hour > 23 || minute > 59 || second > 59)) {
    return null;
  }

  let offsetMinutes = 0;
  const offsetSignChar = match[9];
  if (offsetSignChar !== undefined) {
    const offsetHour = Number.parseInt(match[10] ?? '', 10);
    const offsetMinute =
      match[11] !== undefined ? Number.parseInt(match[11], 10) : 0;
    if (offsetHour > 23 || offsetMinute > 59) return null;
    const sign = offsetSignChar === '-' ? -1 : 1;
    offsetMinutes = sign * (offsetHour * 60 + offsetMinute);
  }

  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond) -
    offsetMinutes * 60_000;
  if (!Number.isFinite(utcMs)) return null;
  return new Date(utcMs);
}

const FULL_TIME =
  /[Tt ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:[Zz]|[+-]\d{2}(?::?\d{2})?)$/;

/** Whether it names one moment: a day, a time to the second and an offset. */
export const isFullTimestamp = (raw: string): boolean =>
  parseTimestamp(raw) !== null && FULL_TIME.test(raw.trim());

/**
 * Parses a nullable server timestamp field strictly: returns `null` when
 * `value` is `null` or `undefined`, and throws if a non-null value is not a
 * valid timestamp string.
 */
export function parseTimestampStrict(
  value: unknown,
  context: string
): Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new Error(`${context}: expected timestamp string`);
  }
  const parsed = parseTimestamp(value);
  if (parsed === null) {
    throw new Error(`${context}: invalid timestamp "${value}"`);
  }
  return parsed;
}
