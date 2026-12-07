import type { Lang } from '../shared';

/** Fills `{name}` placeholders in a message. */
export const fill = (
  template: string,
  values: Record<string, string | number>
) =>
  template.replace(/\{(\w+)\}/gu, (_, key: string) =>
    String(values[key] ?? '')
  );

export const locale = (lang: Lang) => (lang === 'en' ? 'en-GB' : 'vi-VN');

/** "7 December", or "Monday 7 December" with the weekday. */
export function formatDay(day: string, lang: Lang, long = false) {
  return new Intl.DateTimeFormat(locale(lang), {
    ...(long ? { weekday: 'long' as const } : {}),
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}
