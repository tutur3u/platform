import type { Locale } from '../generate/types';
import { enQuestions } from '../ui/i18n/en-questions';
import { viQuestions } from '../ui/i18n/vi-questions';
import type { Finding } from './types';

const WORDS = { en: enQuestions, vi: viQuestions } as const;
type Key = keyof typeof enQuestions;
/** Filled in one go, so that a value which itself holds "{who}" stays as it is written. */
const say = (locale: Locale, key: Key, values: Record<string, string | number>) => WORDS[locale][key].replace(/\{(\w+)\}/g, (whole, name: string) => name in values ? String(values[name]) : whole);
const list = (locale: Locale, items: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(items);

/** What a question should fit in, so that it is read at a glance, and what it may never be longer than. Counted in characters. */
const SHORT = 60;
export const LONGEST = 90;

/** The days of the week as people say them: "Tuesdays and Thursdays", or "Tue and Thu". Sunday is 0. */
export function weekdaysIn(locale: Locale, days: string, short = false) {
  return list(locale, days.split(',').map((day) => {
    // In Vietnamese "T3" is the short form that people write, and "Th 3" is not.
    const name = new Intl.DateTimeFormat(locale, { weekday: !short ? 'long' : locale === 'vi' ? 'narrow' : 'short', timeZone: 'UTC' }).format(Date.UTC(2026, 1, 1 + Number(day)));
    return short ? name : locale === 'en' ? `${name}s` : name.charAt(0).toLocaleLowerCase(locale) + name.slice(1);
  }));
}
export const dayIn = (locale: Locale, day: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.parse(`${day}T00:00:00Z`));

/**
 * A question about a finding without a model, or nothing where the finding needs a reader. Every value stands in the records or was counted there.
 * It says as much as is read at a glance. The rest is left out, not cut off: the records behind it go along when it is asked.
 */
export function plainQuestion(finding: Finding, locale: Locale): string | null {
  const { kind, who, what = '', values, sure, days } = finding;
  if (!sure) return null;
  const number = (value: string | number | undefined) => typeof value === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value) : String(value ?? '');
  const own = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, number(value)]));
  const few = say(locale, 'ask.data.more', { names: who[0] ?? '', n: who.length - 1 });
  const names = who.length > 3 ? [few] : who.length === 1 && values.about ? [`${who[0]} (${values.about})`] : who.length === 3 ? [list(locale, who), few] : [list(locale, who)];
  const places = values.file ? [say(locale, 'ask.data.in', { file: String(values.file) }), ''] : [''];
  const weekdays = values.weekdays === undefined ? [''] : [weekdaysIn(locale, String(values.weekdays)), weekdaysIn(locale, String(values.weekdays), true)];
  const day = days[0] ? dayIn(locale, days[0]) : '';
  /** The first that is short enough: with everything, then without the file, with fewer names, with short days, and in the next wording. */
  const ask = (keys: Key[], people = names, more: Record<string, string> = {}) => {
    const all = keys.flatMap((key) => weekdays.flatMap((weekdays) => people.flatMap((who) => places.map((place) =>
      say(locale, key, { what, day, ...own, who, for: who && say(locale, 'ask.data.for', { who }), in: place, weekdays, ...more })))));
    const best = all.find((text) => text.length <= SHORT) ?? all.reduce((a, b) => b.length < a.length ? b : a);
    return best.length <= LONGEST ? best : null;
  };
  switch (kind) {
    case 'rhythm':
      if (values.common) return ask(['ask.data.rhythmCommon', 'ask.data.rhythmLinks']);
      if (values.high) return what ? ask([values.high === 'time' ? 'ask.data.rhythmLate' : 'ask.data.rhythmHigh'], [...names, '']) : null;
      return ask(values.state ? ['ask.data.rhythmState', 'ask.data.rhythmStateDays'] : ['ask.data.rhythm']);
    case 'change': return what ? ask(['ask.data.change'], who.length ? names : ['']) : null;
    case 'outlier': return what ? ask(['ask.data.outlier']) : null;
    case 'gap': return values.code ? ask(['ask.data.gapCode']) : ask(['ask.data.gapDay'], names, { file: who[0]! });
    case 'twice': return ask(values.one && values.one !== values.two ? ['ask.data.twiceBoth', 'ask.data.twicePlaces'] : ['ask.data.twice']);
    case 'missing': return ask(['ask.data.missing', 'ask.data.missingOne']);
    case 'conflict': return ask(values.oneFile === values.twoFile ? ['ask.data.conflict'] : ['ask.data.conflictFiles', 'ask.data.conflict']);
    case 'due': return ask([what ? 'ask.data.due' : 'ask.data.dueTasks']);
    case 'open': return ask([what ? 'ask.data.open' : 'ask.data.openTasks']);
    case 'empty': return ask(['ask.data.empty']);
    case 'unanswered': return ask(['ask.data.unanswered']);
    // What a name in several files means, only a reader of them can ask well.
    default: return null;
  }
}
