import { dayOf } from './dates';

const TYPED_DAY = /^(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{4}|\d{2})$/;
const TYPED_TIME = /^(\d{1,2})(?:\s*[:.h]\s*(\d{2})|\s*(h|giờ))?\s*(am|pm)?$/i;

/** A stored day as people write it in both languages: "22/12/2026". Anything else stays as it is. */
export function writeDay(day: string) {
  return dayOf(day) === null ? day : day.trim().split('-').reverse().join('/');
}

/**
 * The day someone typed, as YYYY-MM-DD: day first, or year first. An empty string for nothing, and
 * null while it is no date yet, such as "22/12" or "31/2/2026".
 */
export function readDay(text: string) {
  const typed = text.trim();
  if (!typed) return '';
  const run = /^(\d{2})(\d{2})(\d{4})$/.exec(typed);
  const [, date, month, year] = run ?? TYPED_DAY.exec(typed) ?? [];
  const day = year ? `${year.padStart(4, '20')}-${month!.padStart(2, '0')}-${date!.padStart(2, '0')}` : typed;
  return dayOf(day) === null ? null : day;
}

/** Whether typed text can still become something else, such as "22/12/20" on the way to 2026. It is read once the field is left. */
export const unfinished = (text: string) => /^\d{1,2}\D+\d{1,2}\D+\d{2}$|^\d{1,4}$/.test(text.trim());

/** The time someone typed, as HH:MM: "9:30", "0930", "9h30", "9.30 pm" or "21". Empty for nothing, null for no time. */
export function readTime(text: string) {
  const typed = text.trim();
  if (!typed) return '';
  const [, hours, minutes = '00', , half] = TYPED_TIME.exec(/^\d{3,4}$/.test(typed) ? `${typed.slice(0, -2)}:${typed.slice(-2)}` : typed) ?? [];
  if (!hours) return null;
  let hour = Number(hours);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
  }
  return hour > 23 || Number(minutes) > 59 ? null : `${String(hour).padStart(2, '0')}:${minutes}`;
}
