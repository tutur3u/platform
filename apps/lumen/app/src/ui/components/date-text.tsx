import { useI18n } from '../i18n';
import { type Clock, type DateValue, dateAge, dateText, dayOf, momentOf, showDate } from '../lib/dates';
import { useMinute, useRelativeTimes } from '../relative-times';

/** Dates as words, for a sentence or a label. Everywhere else use DateText. */
export function useDates() {
  const { language } = useI18n();
  const relative = useRelativeTimes();
  useMinute();
  return {
    relative,
    exact: (value: DateValue, clock?: Clock) => showDate(value, language, clock),
    full: (value: DateValue, clock?: Clock) => dateText(value, language, { clock, relative }),
  };
}

/** A stored or recorded date: always the exact date, then how long ago it is unless that is turned off in Settings. */
export function DateText({ value, clock, relative = true, className }: {
  value: DateValue; clock?: Clock; relative?: boolean; className?: string;
}) {
  const { language } = useI18n();
  const dates = useDates();
  const time = typeof value === 'string' ? dayOf(value) === null ? momentOf(value) : value.trim() : value;
  if (time === null) return <span className={className}>{value}</span>;
  const age = relative && dates.relative ? dateAge(value, language, clock) : null;
  return (
    <time dateTime={typeof time === 'number' ? new Date(time).toISOString() : time} className={className}>
      {dates.exact(value, clock)}{age && <span className="font-normal"> · {age}</span>}
    </time>
  );
}
