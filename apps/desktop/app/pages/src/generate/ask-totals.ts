import { FACT_WORDS } from '../facts/ask';
import { NAME, NAMES_ARE_DATA } from '../profile/lens';
import { line } from '../review/records';
import type { Locale } from './types';

const NAMES = { en: 'English', vi: 'Vietnamese' } as const;

/** The question decides the language, not the interface. The model tells which it is; Lumen keeps no list of words. */
export const languageRule = (locale: Locale) =>
  `Answer in the language the question is written in, unless it asks for another one. The records may be in other languages. If the question has no language of its own, such as only a name or a number, answer in ${NAMES[locale]}.`;

/**
 * How an answer gives a total. Small models count the names they were sent and call that everyone,
 * so the case without a stated total is shown once in each language.
 */
export const totalsRules = (vietnamese: boolean) => [
  'If evidence is missing, say so. You see only some of the records, so never claim you searched all of them.',
  'Give a total, such as how many people work somewhere, only if a record states it: with its date and citation. If two records give different totals, give the newest and mention the other. If one record holds the whole list, you may count that list.',
  'If no record states the total, name whom or what the records mention without counting them yourself, and say that the total is not recorded. If they name nobody, say only that. Example: "The records name A [1] and B [2] at Company X. They do not state how many people work there in total."' + (vietnamese ? ' In Vietnamese: "Các bản ghi nhắc tới A [1] và B [2] ở Công ty X. Không có bản ghi nào nêu tổng số người làm ở đó."' : ''),
  'How many records the user has is only on the line "Counted by Lumen" right before the question: give that number. It counts everything in scope, not one topic. The heading "Overdue" may give its own count, of late work only. Asked how many records are about something, give no number. List the ones you see and say that Lumen has not counted them. Example: "These records mention Company X: A [1], B [2]. There may be more: Lumen has not counted how many there are in total."' + (vietnamese ? ' In Vietnamese: "Các bản ghi này nhắc tới Công ty X: A [1], B [2]. Có thể còn nữa: Lumen chưa đếm có tổng cộng bao nhiêu bản ghi."' : ''),
];

/** Only for a model with tools. One wrote its questions for an English message in Vietnamese, and took one of two people with the same name. It names no tool, as a model that refuses them gets it too. */
export const ASKING = `
What you ask the person is in that language too, with every option and unit.
If a name in the question fits several records and your answer depends on which is meant, ask which one. Never pick one yourself.`;

/**
 * Said again after the question, for every question: small models follow the last lines of a long prompt best.
 * Without its last sentence they also add remarks, sums and import dates to answers that have nothing to do with them.
 * An answer to a card repeats the card, so `began` is the start of what the person wrote themselves, there or before it, or empty when that does not go along.
 */
export const lastLines = (locale: Locale, asks = false, began?: string) => `${began === undefined ? `Answer in the language of the question above${locale === 'vi' ? '. If it has none, answer in Vietnamese' : ''}`
  : `The question above answers a card, whose language does not count. Answer in the language ${began ? `in which the person wrote this: ${JSON.stringify(began)}` : 'the person wrote in before it'}`}.${asks ? ASKING : ''}
Only if the question asks how many people or records there are: give a number if a record states it, if the line "Counted by Lumen" gives it, or if one record holds the full list, which you may count. Otherwise name them without any number.
For every other question, add no counts, sums, remarks about totals or import dates that it does not ask for.`;

/** Records by their number in the request: the facts of these are not in it, either none of them or not every one. */
export interface MissingFacts { all: number[]; some: number[] }
/** About how long the line about missing facts is. Its room is kept free. */
export const MISSING_CHARS = 400;
const RANGES = 10;

/** [2], [5-9], in the form of a citation, so an answer that repeats one leads to the right records. */
export function ranges(numbers: readonly number[]) {
  const found: [number, number][] = [];
  for (const number of numbers) {
    const last = found.at(-1);
    if (last && last[1] === number - 1) last[1] = number;
    else found.push([number, number]);
  }
  return found.slice(0, RANGES).map(([from, until]) => from === until ? `[${from}]` : `[${from}-${until}]`).join(', ') + (found.length > RANGES ? ' and others' : '');
}

/** How every Vietnamese word is built when it is typed without marks. Most English words are not. */
const SYLLABLE = /^(?:ngh?|[cgknpt]h|tr|gi|qu|[bcdghklmnprstvx])?[aeiouy]{1,3}(?:ch|n[gh]?|[cmpt])?$/;

/**
 * The language of a question, for the few words an answer may repeat. Most Vietnamese words carry a mark, and a name in
 * an English question is only a small part of it. Without marks, words that are built like Vietnamese ones, or too few
 * words to tell, leave it to the interface.
 */
export function questionLanguage(question: string, locale: Locale): Locale {
  const words = question.normalize('NFC').toLowerCase().match(/\p{L}+/gu) ?? [];
  const plain = words.filter((word) => !/[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/.test(word));
  const marked = words.length - plain.length;
  // "Ai in nhãn mật ong?" has few marks, but no word that Vietnamese does not have.
  if (marked) return marked > words.length * 0.4 || locale === 'vi' && marked > 1 && plain.every((word) => SYLLABLE.test(word)) ? 'vi' : 'en';
  return words.length < 4 || words.filter((word) => SYLLABLE.test(word)).length >= words.length * 0.6 ? locale : 'en';
}

/** Names of facts in one line, at most. */
const UNDECIDED = 4;

/** Which records have a fact with several values nobody decided between, by the name of the fact. */
export function undecidedLine(open: readonly { fact: string; at: number }[], language: Locale = 'en') {
  if (!open.length) return '';
  const names = new Map<string, number[]>();
  for (const { fact, at } of open) { const name = line(fact, NAME); names.set(name, [...names.get(name) ?? [], at]); }
  const parts = [...names].slice(0, UNDECIDED).map(([fact, numbers]) => `${JSON.stringify(fact)} of ${ranges([...new Set(numbers)])}`);
  return `\nSeveral values, ${FACT_WORDS[language].open}: ${parts.join('; ')}${names.size > UNDECIDED ? '; and others' : ''}. Lumen looked these up.${NAMES_ARE_DATA} Leave this line out if the question is not about them.`;
}

/** One line right before the question. A mark on each record was overlooked, and had no room when it was needed most. */
export function missingLine({ all, some }: MissingFacts) {
  if (!all.length && !some.length) return '';
  const parts = [all.length && `every fact of ${ranges(all)}`, some.length && `some facts of ${ranges(some)}`].filter(Boolean).join(', and ');
  return `\nNot all facts fit here. Left out: ${parts}. If the question asks which records, how many or all of them, say that not every fact could be read, and never say that the other records have none.`;
}

/** Collections named with their own count. More would crowd out records. */
const NAMED = 12;

/**
 * What Lumen counted by itself for a question: how many records it covers. Lumen writes the same line for every
 * question, so nothing has to guess whether someone asks for a number. How many of them go along stays out of it:
 * a small model gave that as the total.
 */
export function countLine(collections: readonly { name: string; count: number }[], chosen: number | undefined, sent: readonly { linked: boolean }[]) {
  const own = sent.filter((record) => !record.linked).length;
  const filled = collections.filter(({ count }) => count).sort((a, b) => b.count - a.count);
  const total = chosen ?? filled.reduce((sum, { count }) => sum + count, 0);
  const parts = chosen === undefined && filled.length > 1
    ? ` (${filled.slice(0, NAMED).map(({ name, count }) => `${JSON.stringify(name)}: ${count}`).join(', ')}${filled.length > NAMED ? ', and others' : ''})` : '';
  return `Counted by Lumen: ${total} records in total${parts}. ${own < total ? 'Only some of them' : 'All of them'} are shown above.`;
}
