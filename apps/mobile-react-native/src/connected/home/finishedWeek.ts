import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { DayBarsState } from './DayBars';

const WEEK = 7;

/** Midnight on the phone, some days before or after today. */
const dayOf = (now: Date, offset: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);

/** The first of the days that the card needs: this week and the one before. */
export const finishedSince = (now: Date): Date => dayOf(now, 1 - 2 * WEEK);

/**
 * The tasks finished on each of the last seven days, today last, compared with
 * the seven days before. Null when nothing was finished in either of them.
 */
export function finishedWeek(
  times: readonly number[],
  now: Date,
  locale: Locale
): DayBarsState | null {
  const m = getMessages(locale);
  const between = (from: Date, to: Date) =>
    times.filter((time) => time >= from.getTime() && time < to.getTime())
      .length;
  const countText = (count: number) =>
    formatMessage(m.homeFinishedCount, { count }, locale);
  const short = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const full = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const days = Array.from({ length: WEEK }, (_, index) => {
    const day = dayOf(now, index + 1 - WEEK);
    const count = between(day, dayOf(now, index + 2 - WEEK));
    return {
      key: String(day.getTime()),
      weekday: short.format(day),
      count,
      said: `${full.format(day)}: ${countText(count)}`,
    };
  });
  const sum = days.reduce((all, { count }) => all + count, 0);
  const before = between(finishedSince(now), dayOf(now, 1 - WEEK));
  if (sum === 0 && before === 0) return null;
  const more = sum - before;
  const than =
    more === 0
      ? m.homeFinishedSame
      : formatMessage(
          more > 0 ? m.homeFinishedMore : m.homeFinishedFewer,
          { count: Math.abs(more) },
          locale
        );
  return { days, total: `${countText(sum)} · ${than}` };
}
