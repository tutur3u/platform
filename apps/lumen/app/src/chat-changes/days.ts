import { dated } from '../domain/repeat-grammar';
import { addDays } from '../domain/repeat-dates';
import { lower, vietnamese } from './words';

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const TUAN = ['chủ nhật', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu', 'thứ bảy'];
const MONTHS = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'];
const month = (name: string) => MONTHS.findIndex((pattern) => new RegExp(`^${pattern}$`, 'i').test(name)) + 1;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

/** How many days lie between two of them. */
export const daysFrom = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** 02/01/2027 as 01/02/2027, the other day that it can mean. */
export const otherWay = (words: string) => words.replace(/(\d{1,2})([/.-])(\d{1,2})/, '$3$2$1');

/**
 * The day some words mean, or null when they do not say one clear day. A model only finds the words, because a small
 * one counts days wrong.
 */
export function readDay(words: string, today: string, dayFirst = false): string | null {
  const text = lower(words).replace(/^(?:(?:due|by|on|before|until|from|starting|vào|trước|đến|hạn|ngày)\s+)+(?=\D)/u, '').replace(/^(?:by|on|before|due|vào|trước|ngày)\s+/u, '').replace(/[.,]$/, '');
  if (isDay(text)) return text;
  if (/^(?:today|tonight|hôm nay|tối nay)$/.test(text)) return today;
  if (/^(?:tomorrow|ngày mai|mai)$/.test(text)) return addDays(today, 1);
  if (/^(?:the day after tomorrow|ngày kia|ngày mốt|mốt)$/.test(text)) return addDays(today, 2);
  const ahead = /^(?:in )?(\d{1,3}) (days?|weeks?|ngày|tuần)(?: nữa| tới)?$/.exec(text);
  if (ahead) return addDays(today, Number(ahead[1]) * (/^(?:w|tu)/.test(ahead[2]!) ? 7 : 1));
  // "Next Friday" means this week's to some and next week's to others, so it is not one clear day.
  const named = text.replace(/^this\s+/, '').replace(/\s+(?:này)$/, '');
  const day = Math.max(WEEK.indexOf(named), TUAN.indexOf(named));
  if (day >= 0) return addDays(today, ((day - weekday(today) + 6) % 7) + 1);
  let found = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)\.?(?:,? (\d{4}))?$/.exec(text);
  if (found && month(found[2]!)) return dated(today, Number(found[1]), month(found[2]!), found[3] ? Number(found[3]) : undefined);
  found = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(text);
  if (found && month(found[1]!)) return dated(today, Number(found[2]), month(found[1]!), found[3] ? Number(found[3]) : undefined);
  found = /^(?:ngày )?(\d{1,2}) (?:tháng|thg) ?(\d{1,2})(?:,? (?:năm )?(\d{4}))?$/.exec(text);
  if (found) return dated(today, Number(found[1]), Number(found[2]), found[3] ? Number(found[3]) : undefined);
  found = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/.exec(text);
  if (found) {
    let [d, m] = [Number(found[1]), Number(found[2])];
    // 4/5 is one day for some and another for others. It counts only when it cannot be the other way round.
    if (d !== m && d <= 12 && m <= 12 && !dayFirst && !/ngày/.test(lower(words)) && !vietnamese(words)) return null;
    if (m > 12) [d, m] = [m, d];
    return dated(today, d, m, found[3] ? Number(found[3]) : undefined);
  }
  return null;
}
