import { content, fold } from '../domain/words';

/** Digits in groups, as in a phone number or an amount: 0912 345 678, 45,300,000, 2027-05-03. */
const GROUPS = /\d+(?:[\s.,\-–]{1,2}\d+)*/g;
/** Digits that have to stand together before a number written another way counts as the same one, and groups that are read as one. */
const NUMBER = { digits: 4, groups: 6 } as const;

/** Every number in a text without its spaces, dots, commas and hyphens, whole and in parts, as nobody can tell where one ends. */
export function numbersOf(text: string): string[] {
  const found: string[] = [];
  for (const [run] of text.matchAll(GROUPS)) {
    const groups = run.match(/\d+/g)!;
    for (let from = 0; from < groups.length; from += 1) {
      let joined = groups[from]!;
      for (let to = from + 1; to < Math.min(groups.length, from + NUMBER.groups); to += 1) if ((joined += groups[to]!).length >= NUMBER.digits) found.push(joined);
    }
  }
  return found;
}
/** A day of any year. */
export const dayWord = (day: string) => `@${day.slice(5)}`;

/** The words that say what a text is about, its numbers however they are written, and its days, without case or accents. */
export const wordsOf = (text: string) => new Set([...fold(text).filter((word) => content(word) || /\d{2}/.test(word)), ...numbersOf(text),
  ...[...text.matchAll(/\b\d{4}-\d{2}-\d{2}/g)].map(([day]) => dayWord(day))]);

/**
 * Whether an answer holds a word of a record that nothing else explains: not the questions, and not the records that may
 * still be read. It is no proof that the answer quotes it, so in doubt the answer stays out of the next request.
 */
export function quotes(answer: string, record: ReadonlySet<string>, explained: ReadonlySet<string>) {
  for (const word of wordsOf(answer)) if (record.has(word) && !explained.has(word)) return true;
  return false;
}
