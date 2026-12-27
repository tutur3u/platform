import type { StoredRecord } from '../db/store';
import { normalized } from '../domain/unicode';
import { plainWords } from '../find/match';
import { MAX_DOCS, MAX_TOTAL_CHARS } from './outline-spans';
import { buildQueryProfile, computeIdf, foldDiacritics } from './outline-terms';
import { valuesIn } from './outline-values';

/** With fewer records than this, long ones are shortened for the search instead of left out. */
const FEWEST = 100;
const INSIDE = /(?<=\p{L})['’-](?=\p{L})/gu;

/** The beginnings and whole words by which a record may hold one word of the question. */
function formsOf(word: string) {
  // One or two letters begin a word in almost every text.
  if (word.length < 3) return [` ${word} `];
  if (word.endsWith('e')) return [` ${word}`, ` ${word.slice(0, -1)}ing `, ` ${word.slice(0, -1)}ed `];
  return word.endsWith('y') ? [` ${word}`, ` ${word.slice(0, -1)}ies `, ` ${word.slice(0, -1)}ied `] : [` ${word}`];
}

/**
 * Chooses the records the search reads. It takes a limited number of them and of characters, so in a large project
 * those that hold the rarest words of the question go first, however old they are, beside the ones nearest in meaning.
 * In: the nearest in meaning, best first, and every record of the scope, newest first. Out: at most `limit` of them.
 */
export function searchPool(question: string, nearest: readonly StoredRecord[], all: readonly StoredRecord[], limit = MAX_DOCS): StoredRecord[] {
  const every = [...new Map([...nearest, ...all].map((record) => [record.id, record])).values()];
  const texts = every.map(({ data }) => Object.values(data).filter((value) => value !== null && value !== '').join('\n'));
  if (every.length <= limit && texts.reduce((sum, text) => sum + text.length, 0) <= MAX_TOTAL_CHARS) return every;

  const concepts: { forms: Set<string>; keys: Set<string> }[] = [];
  for (const { key, conceptId } of buildQueryProfile(question).terms) {
    const concept = concepts[conceptId] ??= { forms: new Set(), keys: new Set() };
    concept.keys.add(key);
    if (!key.includes('#')) for (const form of formsOf(foldDiacritics(key.replace('~', '')))) concept.forms.add(form);
  }
  const values = valuesIn(normalized(question)).length > 0;
  const found = concepts.map(() => 0);
  const matches = texts.map((text) => {
    const unsigned = text.replace(INSIDE, '');
    const words = plainWords(text) + (unsigned === text ? '' : plainWords(unsigned));
    const holds = new Set(values ? valuesIn(normalized(text)).flatMap((value) => value.holds) : []);
    return concepts.flatMap(({ forms, keys }, at) => {
      if (![...forms].some((form) => words.includes(form)) && ![...keys].some((key) => holds.has(key))) return [];
      found[at]! += 1;
      return [at];
    });
  });
  const rarity = found.map((count) => computeIdf(count, every.length));
  const byWords = every.map((record, index) => ({ record, score: matches[index]!.reduce((sum, at) => sum + rarity[at]!, 0) }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);

  const turns = Array.from({ length: Math.max(nearest.length, byWords.length) }, (_, at) => [nearest[at], byWords[at]?.record]).flat();
  const lengths = new Map(every.map(({ id }, index) => [id, texts[index]!.length]));
  const chosen = new Map<string, StoredRecord>();
  let chars = 0;
  for (const record of [...turns, ...every]) {
    if (!record || chosen.has(record.id)) continue;
    if (chosen.size >= limit) break;
    const length = lengths.get(record.id)!;
    if (chosen.size >= FEWEST && chars + length > MAX_TOTAL_CHARS) continue;
    chosen.set(record.id, record);
    chars += length;
  }
  return [...chosen.values()];
}
