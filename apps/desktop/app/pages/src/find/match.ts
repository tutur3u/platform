import { fold } from '../domain/words';
import { normalized } from '../domain/unicode';

/** What was typed, as whole words without case or accents. The last word may still be unfinished. */
export interface Query { text: string; words: string[]; run: string }

export function readQuery(typed: string): Query {
  const text = normalized(typed).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
  const words = fold(text);
  return { text, words, run: ` ${words.join(' ')}` };
}

/** The words of `fold` with one space around each. Written without a list, as every record is read on every letter typed. */
export const plainWords = (text: string) =>
  ` ${normalized(text.toLowerCase(), 'NFKD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Every word is there: whole ones as they are, the last one at least begun. */
const holds = (text: string, { words }: Query) =>
  words.every((word, index) => text.includes(index === words.length - 1 ? ` ${word}` : ` ${word} `));

/**
 * How well a name and the words around it match, lowest first, or undefined when they do not. A name comes before
 * the text around it, words side by side before the same words apart, and the typed accents before others.
 */
export function rank(query: Query, name: string, around = ''): number | undefined {
  if (!query.words.length) return undefined;
  const exact = (text: string) => normalized(text).toLowerCase().includes(query.text) ? 0 : 0.5;
  const title = plainWords(name);
  if (title === `${query.run} `) return exact(name);
  if (title.startsWith(query.run)) return 1 + exact(name);
  if (title.includes(query.run)) return 2 + exact(name);
  if (holds(title, query)) return 3;
  // One letter begins a word in almost every text.
  if (query.run.length < 3 || !around) return undefined;
  const text = plainWords(around);
  if (text.includes(query.run)) return 4 + exact(around);
  return holds(title + text, query) ? 5 : undefined;
}

const LENGTH = 140;
const BEFORE = 40;

/** The part of a plain text around the first match, cut between words, or undefined when it holds none. */
export function around(plain: string, { words }: Query) {
  const tokens = [...plain.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((match) => ({ at: match.index, word: fold(match[0]).join('') }));
  const same = (index: number, word: number) => {
    const token = tokens[index]?.word;
    return token !== undefined && (word === words.length - 1 ? token.startsWith(words[word]!) : token === words[word]);
  };
  let found = tokens.findIndex((_, index) => words.every((__, word) => same(index + word, word)));
  if (found < 0) found = tokens.findIndex((_, index) => words.some((__, word) => same(index, word)));
  return found < 0 ? undefined : cut(plain, tokens[found]!.at);
}

/** A line of a plain text that shows what is at `at`. */
export function cut(plain: string, at = 0) {
  let start = 0;
  if (at > BEFORE) {
    const space = plain.indexOf(' ', at - BEFORE);
    start = space < 0 || space >= at ? at : space + 1;
  }
  const end = start + LENGTH;
  if (end >= plain.length) return `${start ? '…' : ''}${plain.slice(start)}`;
  const last = plain.lastIndexOf(' ', end);
  return `${start ? '…' : ''}${plain.slice(start, last > start ? last : end).trimEnd()}…`;
}
