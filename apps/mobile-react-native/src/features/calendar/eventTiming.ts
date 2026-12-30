import type { Messages } from '../../l10n';
import type { CalendarEventItem } from './types';

/** When an event is, how long it takes and which calendar it comes from. */
export function eventTimingLabel(
  event: CalendarEventItem,
  m: Messages
): string {
  return [
    event.isAllDay ? m.calendarAllDay : event.timeRangeLabel,
    event.isAllDay ? null : event.durationLabel,
    event.sourceLabel,
  ]
    .filter(Boolean)
    .join(' · ');
}
