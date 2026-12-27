import { content, fold } from '../domain/words';

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
/** Answers already found, because the same words come back in every record. Erasing a record empties it. */
export const judged = new Map<string, boolean>();
const JUDGED = 20_000;
/** A word worth showing: it says what a text is about, in any language, with its accents kept. */
export const meaningful = (word: string) => {
  const known = judged.get(word);
  if (known !== undefined) return known;
  const [key, ...rest] = fold(word);
  const answer = Boolean(key && !rest.length && key.length >= 3 && content(key));
  if (judged.size >= JUDGED) judged.clear();
  if (word.length <= 40) judged.set(word, answer);
  return answer;
};

/** Words and two-word phrases of a text by how often they appear; the shown form is the first one written. */
export function phrases(text: string) {
  const found = new Map<string, { label: string; count: number }>();
  const add = (label: string) => {
    const key = label.toLowerCase();
    const entry = found.get(key);
    if (entry) entry.count += 1;
    else found.set(key, { label, count: 1 });
  };
  let previous: { word: string; end: number } | undefined;
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    if (!meaningful(word)) { previous = undefined; continue; }
    if (word.length >= 4 && word.length <= 32) add(word);
    if (previous && /^[ \t]$/.test(text.slice(previous.end, match.index)) && previous.word.toLowerCase() !== word.toLowerCase()) {
      const phrase = `${previous.word} ${word}`;
      if (phrase.length <= 40) add(phrase);
    }
    previous = { word, end: match.index + word.length };
  }
  return found;
}

/** Up to `limit` topics a text repeats, phrases before the single words inside them, and none that `skip` names. */
export function topics(text: string, limit = 5, skip?: (label: string) => boolean) {
  const ranked = [...phrases(text.slice(0, 20_000)).values()].filter((item) => item.count > 1 && !skip?.(item.label))
    .sort((a, b) => b.count * (b.label.includes(' ') ? 2 : 1) - a.count * (a.label.includes(' ') ? 2 : 1) || a.label.localeCompare(b.label));
  const kept: string[] = [];
  for (const { label } of ranked) {
    const key = label.toLowerCase();
    if (!kept.some((item) => item.toLowerCase().includes(key) || key.includes(item.toLowerCase()))) kept.push(label);
    if (kept.length === limit) break;
  }
  return kept;
}

export const termSet = (text: string) => new Set(fold(text).filter((word) => word.length >= 3 && content(word)));

export function overlap(terms: Set<string>, text: string) {
  let count = 0;
  for (const word of new Set(fold(text))) if (terms.has(word)) count += 1;
  return count;
}

/** The meaningful words as written, lower-cased, for matching stored text that keeps its accents. */
export const plainWords = (text: string) => [...new Set((text.match(WORD) ?? []).filter(meaningful).map((word) => word.toLowerCase()))];
