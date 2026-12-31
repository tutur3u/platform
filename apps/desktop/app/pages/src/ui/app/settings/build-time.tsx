import { useI18n } from '../../i18n';
import { dateAge, dateLocale, showDate } from '../../lib/dates';
import { useMinute, useRelativeTimes } from '../../relative-times';

const HOUR = 3_600_000;

/**
 * "10 hours ago", also when that was yesterday, and in days after a day. Null for
 * a build from the future: then the clock of this computer is wrong.
 */
export function builtAgo(at: number, language: string, now: number) {
  const passed = now - at;
  if (!(passed >= 0)) return null;
  if (passed >= 24 * HOUR) return dateAge(at, language, 'minutes', now);
  const format = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
  const minutes = Math.floor(passed / 60_000);
  if (minutes < 1) return format.format(0, 'second');
  return minutes < 60
    ? format.format(-minutes, 'minute')
    : format.format(-Math.floor(passed / HOUR), 'hour');
}

/** How long ago this app was built, and the exact time where the person is. */
export function BuildTime({ at }: { at: number }) {
  const { language } = useI18n();
  const isRelative = useRelativeTimes();
  // Draws it again each minute.
  useMinute();
  const ago = isRelative ? builtAgo(at, language, Date.now()) : null;
  const whole = new Intl.DateTimeFormat(dateLocale(language), {
    dateStyle: 'full',
    timeStyle: 'long',
  }).format(at);
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={whole}
      className="flex flex-wrap items-baseline justify-end gap-x-2"
    >
      {ago && <span>{ago}</span>}
      <span className={ago ? 'font-normal text-muted-foreground text-xs' : ''}>
        {showDate(at, language, 'minutes')}
      </span>
    </time>
  );
}
