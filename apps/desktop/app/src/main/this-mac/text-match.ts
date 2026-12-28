/**
 * How typed words find an entry, without case or accents. The rules are those
 * of Lumen, from `apps/lumen/app/src/find/match.ts` and the two files it uses.
 * Until both build from one package, a test compares what they answer.
 */

/** No letter carries this many marks. Vietnamese has at most two. */
const MANY_MARKS = /(\p{M}{8})\p{M}+/gu;

/**
 * `normalize` for text a person or a file brings. Sorting the marks after a
 * letter takes time by the square of their number, so long runs are cut first.
 */
const normalized = (text: string, form: 'NFC' | 'NFKD' = 'NFC') =>
  text.replace(MANY_MARKS, '$1').normalize(form);

/** Lower case, without accents, also those of Vietnamese. */
const unmarked = (text: string) =>
  normalized(text.toLowerCase(), 'NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
const fold = (text: string): string[] =>
  unmarked(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of `fold` with one space around each. */
const plainWords = (text: string) =>
  ` ${unmarked(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/** What was typed. The last word may still be unfinished. */
export type Query = { text: string; words: string[]; run: string };

export function readQuery(typed: string): Query {
  const text = normalized(typed)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  const words = fold(text);
  return { text, words, run: ` ${words.join(' ')}` };
}

/** Every word is there: whole ones as they are, the last one at least begun. */
const holds = (text: string, { words }: Query) =>
  words.every((word, at) =>
    text.includes(at === words.length - 1 ? ` ${word}` : ` ${word} `)
  );

/**
 * How well a name and the text with it match, the best lowest, or undefined
 * when they do not. A name comes before the text, words side by side before
 * the same words apart, and the typed accents before others.
 */
export function rank(
  query: Query,
  name: string,
  more = ''
): number | undefined {
  if (query.words.length === 0) return undefined;
  const exact = (text: string) =>
    normalized(text).toLowerCase().includes(query.text) ? 0 : 0.5;
  const title = plainWords(name);
  if (title === `${query.run} `) return exact(name);
  if (title.startsWith(query.run)) return 1 + exact(name);
  if (title.includes(query.run)) return 2 + exact(name);
  if (holds(title, query)) return 3;
  // One letter begins a word in almost every text.
  if (query.run.length < 3 || !more) return undefined;
  const text = plainWords(more);
  if (text.includes(query.run)) return 4 + exact(more);
  return holds(title + text, query) ? 5 : undefined;
}

const LENGTH = 140;
const BEFORE = 40;

/** The part of a text around the first match, or undefined without one. */
export function around(plain: string, { words }: Query): string | undefined {
  const tokens = [...plain.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((match) => ({
    at: match.index,
    word: fold(match[0]).join(''),
  }));
  const same = (index: number, at: number) => {
    const token = tokens[index]?.word;
    const word = words[at] ?? '';
    if (token === undefined) return false;
    return at === words.length - 1 ? token.startsWith(word) : token === word;
  };
  let found = tokens.findIndex((_, index) =>
    words.every((_word, at) => same(index + at, at))
  );
  if (found < 0)
    found = tokens.findIndex((_, index) =>
      words.some((_word, at) => same(index, at))
    );
  const token = tokens[found];
  return token && cut(plain, token.at);
}

/** A line of a text that shows what is at `at`, cut between words. */
function cut(plain: string, at: number): string {
  let start = 0;
  if (at > BEFORE) {
    const space = plain.indexOf(' ', at - BEFORE);
    start = space < 0 || space >= at ? at : space + 1;
  }
  const end = start + LENGTH;
  const before = start > 0 ? '…' : '';
  if (end >= plain.length) return `${before}${plain.slice(start)}`;
  const last = plain.lastIndexOf(' ', end);
  return `${before}${plain.slice(start, last > start ? last : end).trimEnd()}…`;
}
