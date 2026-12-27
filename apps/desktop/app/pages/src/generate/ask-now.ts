import type { Store, StoredRecord } from '../db/store';
import type { Field } from '../domain/fields';
import { addDays } from '../domain/repeat-dates';
import { finished, localDay, RULES } from '../guidance/facts';
import { dayOf } from '../ui/lib/dates';
import { isAsOf } from '../ui/lib/record-values';
import { daysApart, daysOf, importedIds } from './ask-order';
import { dayWords, fieldWords } from './in-words';
import type { Locale } from './types';

/** Date fields named beside an excerpt, which may not hold them. */
const FIELDS = 4;

const weekday = (day: string, language: string) => new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(dayOf(day)!);
/** Such as "GMT+07:00". Its name says a place, and a small model asked an English question then guessed the language and the money of that place. In Vietnamese the name stays. */
const zone = (now: number, language: Locale) => language === 'vi' ? Intl.DateTimeFormat().resolvedOptions().timeZone : new Intl.DateTimeFormat('en', { timeZoneName: 'longOffset' }).formatToParts(now).find(({ type }) => type === 'timeZoneName')!.value;
/** Weeks start on Monday, as repeats do. */
export const monday = (day: string) => addDays(day, -((new Date(dayOf(day)!).getUTCDay() + 6) % 7));

/**
 * The day where the person is. It changes every day, so it goes just before the question,
 * after everything a model server can keep from an earlier request.
 */
export function todayLine(now: number, locale: Locale) {
  const today = localDay(now);
  const week = monday(today);
  const own = locale === 'vi' ? ` (${weekday(today, 'vi')})` : '';
  return `Today is ${weekday(today, 'en')}${own}, ${today}, time zone ${zone(now, locale)}. This week is ${week} to ${addDays(week, 6)}.`;
}

/** The same for a chat, with the days as an answer writes them. In another language they stand there twice. */
export function todayWords(now: number, language: Locale) {
  const today = localDay(now);
  const week = monday(today);
  const own = language === 'en' ? '' : ` (${dayWords(today, language)})`;
  return `Today is ${dayWords(today, 'en')}${own}, time zone ${zone(now, language)}. This week is ${dayWords(week, language)} to ${dayWords(addDays(week, 6), language)}.`;
}

/** The same every day, so it can stay with the instructions. */
export const DATE_RULES = [
  'The line "Today is" near the question says what day it is. Write a date in an answer in full, as dates are written here, in the language of the answer. Work out "this week", "tomorrow" or "overdue" from it, and check it against the dates of each record.',
  'After a record\'s number, "added", "imported" and "changed" say when it was saved here, which can be long after it was written. Words such as "today" or "this week" inside a record mean the time it was written. Never present an old plan as current.',
  'If the question is about now and only old records help, say so in the first sentence, with their date. If a record says it may be out of date, or records disagree, rely on the newer one.',
];

/** The dates of a record in a few words. Whole records already hold their date fields, so only an excerpt names them. */
export function recordDates(store: Store) {
  const known = new Map<string, Field[]>();
  return (record: StoredRecord, excerpt: boolean, language: Locale = 'en') => {
    const parts: string[] = [];
    const day = (value: string) => dayWords(value, language);
    if (excerpt) {
      let fields = known.get(record.collectionId);
      if (!fields) known.set(record.collectionId, fields = store.getCollection(record.collectionId).fields);
      parts.push(...fields.filter((field) => (field.type === 'date' || isAsOf(field)) && dayOf(record.data[field.key]) !== null)
        .slice(0, FIELDS).map((field) => `${JSON.stringify(fieldWords(store.getCollection(record.collectionId), field, language))} ${day(String(record.data[field.key]))}`));
      if (finished(fields, record.data)) parts.push('finished');
    }
    const [added, changed] = [localDay(record.createdAt), localDay(record.updatedAt)];
    parts.push(`${importedIds(store, [record.id]).size ? 'imported' : 'added'} ${day(added)}`, ...(changed === added ? [] : [`changed ${day(changed)}`]));
    // A date has a comma of its own.
    return ` (${parts.join('; ')})`;
  };
}

/** Says how old the newest of the records sent is, when none of them is recent. A small model does not work that out. */
export function ageLine(store: Store, records: readonly StoredRecord[], now: number, language: Locale) {
  const today = localDay(now);
  const newest = [...daysOf(store, records, today).values()].sort().at(-1);
  if (!newest || daysApart(newest, today) <= RULES.stale) return '';
  return ` The newest dated record above is from ${dayWords(newest, language)}, ${daysApart(newest, today)} days ago.`;
}
