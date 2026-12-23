import { buildTermBag, type QueryProfile, type TermBag } from './outline-terms';
import type { IndexedOutlineDoc } from './outline-tree';
import { type Table, tablesIn } from './table-heads';
import type { Hit } from './types';

type Words = ReadonlySet<number>;
const join = (...sets: Words[]): Words => new Set(sets.flatMap((set) => [...set]));
/** Read once for each document, as one index answers many questions. */
const known = new WeakMap<IndexedOutlineDoc, Table[]>();
const holds = (words: Words, all: Words) => [...all].every((word) => words.has(word));

/**
 * Moves a passage to the line that says it all. A passage is scored as a whole, so several rows of a table about one
 * thing, beside a row about the other, win from the single row about both. When one line elsewhere in the document,
 * with its headings, holds every word of the question that this passage only has on different lines, the part with
 * that line is the better one. No word that was found is lost, and the place of the document among others stays.
 * If no line does, the names of the columns count for every row under them, as in "the amount for insurance".
 */
export function onOneLine(doc: IndexedOutlineDoc, hit: Hit, query: QueryProfile): Hit {
  if (doc.leaves.length < 2) return hit;
  const inBag = ({ terms }: TermBag): Words => new Set(query.terms.filter(({ key }) => terms.has(key)).map(({ conceptId }) => conceptId));
  const read = new Map<string, Words>();
  /** The words of the question that a text holds. */
  const wordsIn = (text: string): Words => {
    let words = read.get(text);
    if (!words) read.set(text, words = inBag(buildTermBag(text).bag));
    return words;
  };
  const above = wordsIn(hit.path.join('\n'));
  const wanted = join(above, wordsIn(hit.excerpt));
  if (wanted.size < 2) return hit;

  /** The most words that one line of a part holds, when they are all that is wanted. */
  const best = (start: number, end: number, headings: Words, headOf: (at: number) => Words) => {
    let most = 0;
    let at = start;
    for (const line of doc.text.slice(start, end).split('\n')) {
      const words = join(headings, wordsIn(line), headOf(at));
      if (words.size > most && holds(words, wanted)) most = words.size;
      at += line.length + 1;
    }
    return most;
  };
  /** The passage itself when it has such a line, otherwise the part that has it. */
  const look = (names: Words, headOf: (at: number) => Words): Hit | undefined => {
    if (best(hit.start, hit.end, above, headOf)) return hit;
    let found: Hit | undefined;
    let most = 0;
    for (const { start, end, path, terms } of doc.leaves) {
      const headings = wordsIn(path.join('\n'));
      const all = join(headings, inBag(terms), names);
      if (all.size <= most || !holds(all, wanted)) continue;
      const size = best(start, end, headings, headOf);
      if (size <= most) continue;
      most = size;
      found = { ...hit, path: [...path], excerpt: doc.text.slice(start, end), start, end };
    }
    return found;
  };

  const none: Words = new Set();
  const plain = look(none, () => none);
  if (plain) return plain;
  let heads = known.get(doc);
  if (!heads) known.set(doc, heads = tablesIn(doc.text));
  const tables = heads.map((table) => ({ ...table, words: wordsIn(table.head) })).filter(({ words }) => words.size);
  if (!tables.length) return hit;
  return look(join(...tables.map(({ words }) => words)), (at) => tables.find(({ start, end }) => at > start && at <= end)?.words ?? none) ?? hit;
}
