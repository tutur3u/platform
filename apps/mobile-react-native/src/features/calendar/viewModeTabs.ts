import type { Messages } from '../../l10n';
import type { CalendarViewMode } from './types';

/** The tabs of the views an app offers, in the order it lists them. */
export function calendarViewModeTabs(
  m: Messages,
  modes: readonly CalendarViewMode[]
): { key: CalendarViewMode; label: string }[] {
  const labels: Record<CalendarViewMode, string> = {
    agenda: m.calendarAgendaView,
    day: m.calendarDayView,
    threeDays: m.calendarThreeDayView,
    week: m.calendarWeekView,
    month: m.calendarMonthView,
  };
  return modes.map((key) => ({ key, label: labels[key] }));
}

export const ALL_VIEW_MODES: readonly CalendarViewMode[] = [
  'agenda',
  'day',
  'threeDays',
  'week',
  'month',
];
