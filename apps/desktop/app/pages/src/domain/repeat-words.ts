import { type Freq, parseRepeat, parseRule, type Rule, ruleText, writeRepeat } from './repeat';
import type { Draft, Language, Unit } from './repeat-grammar';
import { english } from './repeat-words-en';
import { vietnamese } from './repeat-words-vi';
import { normalized } from './unicode';

/**
 * Finds repeating time in text: only wording with one clear meaning gives a rule. Everything else is a question for
 * the person, and a sentence about the past, a doubt or a name such as "Quarterly report" gives nothing at all.
 */
export type RepeatQuestion =
  /** The word has two meanings, such as "biweekly". */
  | 'meaning'
  /** How often is known, but not on which days: "twice a week". */
  | 'days'
  /** No day is named: "monthly". The record's own date can say it. */
  | 'day'
  /** Until when could not be read. */
  | 'limit'
  /** The lunar calendar, which Lumen cannot follow yet. */
  | 'lunar'
  /** "Mùng 1": usually the lunar calendar, so the solar day is only a possible meaning. */
  | 'solar';
export interface RepeatFound {
  /** The words it was read from, as written. */
  phrase: string;
  /** The sentence around them. */
  line?: string;
  /** What to store. With a question, what one possible answer would store. */
  rule?: string;
  ask?: RepeatQuestion;
  /** The meanings to choose from. `times` a period has no days yet. */
  options?: { rule?: string; times?: number; freq?: Freq }[];
}

const FREQ: Record<Unit, [Freq, number]> = {
  minute: ['MINUTELY', 1], hour: ['HOURLY', 1], day: ['DAILY', 1], week: ['WEEKLY', 1], month: ['MONTHLY', 1], quarter: ['MONTHLY', 3], year: ['YEARLY', 1],
};
const DAYS: Partial<Record<Unit, number>> = { day: 1, week: 7 };
const MONTHS: Partial<Record<Unit, number>> = { month: 1, quarter: 3, year: 12 };

function finish(draft: Draft): Omit<RepeatFound, 'phrase'> {
  if (draft.ask === 'meaning' || draft.ask === 'days') return { ask: draft.ask, options: draft.options };
  const [freq, times] = FREQ[draft.unit];
  const { days = [], monthDays = [], months = [], positions = [], until, length, start } = draft;
  const interval = (draft.n ?? 1) * times;
  let { count } = draft;
  if (length) {
    const share = DAYS[length.unit] && DAYS[draft.unit] ? DAYS[length.unit]! / DAYS[draft.unit]! : MONTHS[length.unit] && MONTHS[draft.unit] ? MONTHS[length.unit]! / MONTHS[draft.unit]! : 0;
    // "every month for 6 weeks" has no plain number of times.
    if (!share || length.n * share % 1) draft.ask = 'limit';
    else count = Math.ceil(length.n * share / (draft.n ?? 1)) * Math.max(1, days.length, monthDays.length);
  }
  if (interval > 1_000 || (count !== undefined && until !== undefined)) return { ask: 'limit' };
  const rule: Rule = { freq, interval, days, monthDays, months, positions, ...(count !== undefined ? { count } : until ? { until } : {}) };
  // Written and read once, so nothing leaves here that could not be stored.
  const text = parseRule(ruleText(rule)) && ruleText(rule);
  if (!text) return { ask: 'limit' };
  const known = freq === 'WEEKLY' ? days.length : freq === 'MONTHLY' ? days.length || monthDays.length : freq === 'YEARLY' ? months.length && (monthDays.length || days.length) : true;
  const value = start ? writeRepeat({ ...rule, start, skipped: [], moved: [] }) : text;
  const ask = draft.ask ?? (known || start ? undefined : 'day');
  return { rule: value, ...(ask && { ask }) };
}

function read(sentence: string, language: Language, today: string, loose: boolean): (RepeatFound & { at: number; end: number }) | null {
  const text = sentence.toLocaleLowerCase();
  // A letter that changes length in lower case would point at the wrong words.
  if (text.length !== sentence.length || (!loose && language.never(text))) return null;
  const base = language.base(text, loose, today);
  const lunar = language.lunar(text, Boolean(base));
  if (lunar) return { phrase: sentence.trim().slice(0, 120), ask: 'lunar', at: 0, end: sentence.length };
  if (!base || base.draft.n === 0) return null;
  let { end } = base;
  for (let step = 0; step < 6; step += 1) {
    const more = language.tail(text.slice(end), base.draft, today);
    if (!more) break;
    end += more;
  }
  if (!loose && language.named(text.slice(0, base.at), text.slice(base.at, end), text.slice(end))) return null;
  return { phrase: sentence.slice(base.at, end).trim(), ...finish(base.draft), at: base.at, end };
}

/** Sentences, without cutting at "1.5" or "9 a.m. on". */
const sentences = (text: string) => normalized(text).split(/\n+|(?<=[.!?;])\s+(?=[\p{Lu}\p{N}"“(-])|(?<=[!?;])\s+/u);

/** Every repeat a text could mean, at most one per sentence. */
export function repeatsIn(text: string, today: string, limit = 5): RepeatFound[] {
  const found = new Map<string, RepeatFound>();
  for (const sentence of sentences(text.slice(0, 20_000))) {
    if (found.size >= limit) break;
    if (sentence.trim().length < 5) continue;
    const item = read(sentence, vietnamese, today, false) ?? read(sentence, english, today, false);
    if (!item) continue;
    const { at: _, end: __, ...read_ } = item;
    const rest: RepeatFound = { ...read_, line: sentence.trim().slice(0, 300) };
    const key = `${rest.ask ?? ''}:${rest.rule ?? rest.phrase.toLocaleLowerCase()}`;
    if (!found.has(key)) found.set(key, rest);
  }
  return [...found.values()];
}

/** Whether the sentence says more than how often, so there is something to do. */
export const saysWhat = ({ phrase, line = phrase }: RepeatFound) => /\p{L}{2}/u.test(line.replace(phrase, ' ')) || line.length > phrase.length + 20;
/** What is to be done, without how often: "Water the plants every week" is about watering the plants. */
export function taskTitle({ phrase, line = phrase }: RepeatFound) {
  const rest = line.replace(phrase, ' ').replace(/\s+/g, ' ').replace(/\s+([.,;:!])/g, '$1').replace(/^[\s.,;:–—*•-]+|[\s.,;:–—-]+$/g, '');
  const words = rest.match(/\p{L}+/gu)?.length ?? 0;
  const title = words >= 2 ? rest : line.replace(/^[\s*•-]+|[\s.]+$/g, '');
  return title.length > 200 ? `${title.slice(0, 199).trimEnd()}…` : title;
}

/** What the person typed as a repeat: a rule, or words that say nothing else. */
export function readRepeat(typed: string, today: string): RepeatFound | null {
  const text = normalized(typed).trim();
  if (!text || text.length > 2_000) return null;
  const stored = parseRepeat(text);
  if (stored) return { phrase: text, rule: stored.start ? writeRepeat(stored) : ruleText(stored) };
  if (text.length > 200) return null;
  const plain = text.replace(/^(?:repeats?|lặp lại|lặp)\s+/iu, '');
  for (const attempt of [plain, `every ${plain}`, `mỗi ${plain}`]) {
    for (const language of [vietnamese, english]) {
      const item = read(attempt, language, today, true);
      if (item && !/[\p{L}\p{N}]/u.test(attempt.slice(0, item.at) + attempt.slice(item.end))) return { phrase: text, rule: item.rule, ask: item.ask, options: item.options };
    }
  }
  return null;
}
