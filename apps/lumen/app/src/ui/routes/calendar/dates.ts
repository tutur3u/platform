import type { RecordData } from '../../types';

export const modes = ['month', 'week', 'agenda'] as const;
/** The view to start with. A month does not fit on a phone, so a narrow window starts with the agenda. */
export function calendarMode(value: string | null, narrow = false) {
  if (narrow) return 'agenda';
  return modes.find((mode) => mode === value) ?? 'month';
}

const pad = (n: number) => String(n).padStart(2, '0');
export function today(now = new Date()) {
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
}

// Calendar arithmetic uses a UTC grid. Only "today" is an instant in the user's zone.
export const civil = (day: string) => new Date(day + 'T00:00:00Z');
const iso = (date: Date) => date.toISOString().split('T')[0]!;
export function shift(day: string, offset: number) {
  const date = civil(day);
  date.setUTCDate(date.getUTCDate() + offset);
  return iso(date);
}
export function monthStart(day: string, offset = 0) {
  const date = civil(day);
  date.setUTCMonth(date.getUTCMonth() + offset, 1);
  return iso(date);
}
export function days(day: string, week: boolean) {
  const anchor = week ? day : monthStart(day);
  const first = shift(anchor, -((civil(anchor).getUTCDay() + 6) % 7));
  return Array.from({ length: week ? 7 : 42 }, (_, i) => shift(first, i));
}
export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(+civil(day)) && iso(civil(day)) === day;
}
export function validRange(start: string, end: string, from: string, to: string) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  return (
    validDay(start) &&
    validDay(end) &&
    start <= end &&
    ((!from && !to) || (time.test(from) && time.test(to) && (start < end || from < to)))
  );
}
export function reschedule(data: RecordData, offset: number) {
  return {
    ...data,
    start_date: shift(String(data.start_date), offset),
    end_date: shift(String(data.end_date), offset),
  };
}
export function distance(from: string, to: string) {
  return (+civil(to) - +civil(from)) / 86400000;
}

// Times are local wall-clock values. Keep the editor's inclusive end date.
export function agendaTime(data: RecordData, day: string) {
  if (!data.start_time) return '';
  const start = day === data.start_date ? String(data.start_time) : '00:00';
  const end = day === data.end_date ? String(data.end_time) : '24:00';
  return start === end ? end : start + '–' + end;
}

export function agendaDays<T extends { data: RecordData }>(anchor: string, rows: T[], current: string) {
  return days(anchor, false)
    .filter((day) => day.slice(0, 7) === anchor.slice(0, 7))
    .map((day) => {
      const items = rows.filter(({ data }) => String(data.start_date) <= day && day <= String(data.end_date));
      const start = (data: RecordData) =>
        !data.start_time ? '' : data.start_date === day ? String(data.start_time) : '00:00';
      items.sort(
        (a, b) =>
          start(a.data).localeCompare(start(b.data)) ||
          String(a.data.title).localeCompare(String(b.data.title))
      );
      return { day, items };
    })
    .filter(({ day, items }) => day === current || items.length > 0);
}
