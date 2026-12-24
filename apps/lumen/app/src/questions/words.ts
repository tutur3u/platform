import type { Locale } from '../generate/types';
import { enQuestions } from '../ui/i18n/en-questions';
import { viQuestions } from '../ui/i18n/vi-questions';
import type { Finding } from './types';

const WORDS = { en: enQuestions, vi: viQuestions } as const;
type Key = keyof typeof enQuestions;
/** Filled in one go, so that a value which itself holds "{who}" stays as it is written. */
const say = (locale: Locale, key: Key, values: Record<string, string | number>) => WORDS[locale][key].replace(/\{(\w+)\}/g, (whole, name: string) => name in values ? String(values[name]) : whole);
const list = (locale: Locale, items: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(items);

/** The days of the week as people say them: "Tuesdays and Thursdays". Sunday is 0. */
export function weekdaysIn(locale: Locale, days: string) {
  return list(locale, days.split(',').map((day) => {
    const name = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 1, 1 + Number(day)));
    return locale === 'en' ? `${name}s` : name.charAt(0).toLocaleLowerCase(locale) + name.slice(1);
  }));
}
export const dayIn = (locale: Locale, day: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.parse(`${day}T00:00:00Z`));

/** A question about a finding without a model, or nothing where the finding needs a reader. Every value stands in the records or was counted there. */
export function plainQuestion(finding: Finding, locale: Locale): string | null {
  const { kind, who, what = '', values, sure, days } = finding;
  if (!sure) return null;
  const number = (value: string | number | undefined) => typeof value === 'number' ? new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value) : String(value ?? '');
  const names = who.length > 3 ? say(locale, 'ask.data.more', { names: who[0]!, n: who.length - 1 }) : who.length === 1 && values.about ? `${who[0]} (${values.about})` : list(locale, who);
  const place = values.file ? say(locale, 'ask.data.in', { file: String(values.file) }) : '';
  const ask = (key: Key, more: Record<string, string | number> = {}) => say(locale, key, { who: names, what, in: place, ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, number(value)])), ...more });
  const day = days[0] ? dayIn(locale, days[0]) : '';
  switch (kind) {
    case 'rhythm': {
      const weekdays = weekdaysIn(locale, String(values.weekdays));
      if (values.common) return ask('ask.data.rhythmCommon', { weekdays });
      if (values.high) return what ? ask(values.high === 'time' ? 'ask.data.rhythmLate' : 'ask.data.rhythmHigh', { weekdays }) : null;
      return ask(values.state ? 'ask.data.rhythmState' : 'ask.data.rhythm', { weekdays });
    }
    case 'change': return what ? ask(who.length ? 'ask.data.changeWho' : 'ask.data.change', { day }) : null;
    case 'outlier': return what ? ask('ask.data.outlier') : null;
    case 'gap': return values.code ? ask('ask.data.gapCode') : ask('ask.data.gapDay', { file: who[0]!, day });
    case 'twice': return ask(values.one && values.one !== values.two ? 'ask.data.twiceBoth' : 'ask.data.twice');
    case 'missing': return ask('ask.data.missing');
    case 'conflict': return ask(values.oneFile === values.twoFile ? 'ask.data.conflict' : 'ask.data.conflictFiles');
    case 'due': return ask(what ? 'ask.data.due' : 'ask.data.dueTasks', { day });
    case 'open': return ask(what ? 'ask.data.open' : 'ask.data.openTasks');
    case 'empty': return ask('ask.data.empty');
    case 'unanswered': return ask('ask.data.unanswered');
    // What a name in several files means, only a reader of them can ask well.
    default: return null;
  }
}
