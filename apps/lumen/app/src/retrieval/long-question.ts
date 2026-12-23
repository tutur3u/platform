import { buildQueryProfile, buildTermBag, foldDiacritics, type QueryProfile, type TermBag } from './outline-terms';
import type { IndexedOutlineDoc } from './outline-tree';

/** A record has to hold a third of the words of a question, or this many. Below `FEW` words one is enough. */
const SHARE = 1 / 3;
const ENOUGH = 3;
const FEW = 5;
/** What a long question finds is dropped when it is weaker than this part of the best. */
const CUT = 0.5;
/** So many are read closely, best first. */
const READ = 120;
const SENTENCE = /(?<=[.!?…:;。！？])\s+|\n+/;

/** People explain why they ask. Vietnamese is counted by syllable, so two everyday sentences soon hold thirty words. */
const isLong = (query: QueryProfile) => query.conceptCount * SHARE > ENOUGH;

/** Adds to a long question which of its words stand in which sentence, as only one of them may really ask something. */
export function withSentences(question: string, query: QueryProfile): QueryProfile {
  if (!isLong(query)) return query;
  const places = new Map(query.conceptKeys.map((key, id) => [key, id]));
  const sentences = question.split(SENTENCE).map((part) => buildQueryProfile(part).conceptKeys.flatMap((key) => places.get(key) ?? []));
  return { ...query, sentences: sentences.filter((part) => part.length) };
}

const enough = (found: number, all: number) => found > 0 && (all < FEW || found >= Math.min(ENOUGH, all * SHARE));

/** Whether the question holds the whole name of a record, its words in a row. */
function named(query: QueryProfile, title: TermBag) {
  const [parts, asked] = title.bigrams.size ? [title.bigrams, query.bigrams] : [title.terms, query.terms];
  const inQuestion = (part: string) => asked.some(({ key }) => key === part);
  // A part that begins with ~ repeats another one without its accents. The question may be typed without them.
  return parts.size > 0 && [...parts.keys()].every((part) => part.startsWith('~') || inQuestion(part) || inQuestion(foldDiacritics(part)));
}

/**
 * Whether the words found support the question or one of its sentences, and are not only a word that both happen to use.
 * A record that the question calls by its name does too. Otherwise, of two with the same name, only the one that shares
 * one more word by chance would be found.
 */
export function supports(query: QueryProfile, found: ReadonlySet<number>, title: TermBag) {
  return enough(found.size, query.conceptCount) || (query.sentences ?? []).some((part) => enough(part.filter((id) => found.has(id)).length, part.length))
    || named(query, title);
}

type Place = { doc: IndexedOutlineDoc; start: number; end: number; path?: string[] };
type Rarity = { docTermIdf: ReadonlyMap<string, number>; defaultDocIdf: number };

/** How rare the words of the question are that stand together, in one sentence or row of a passage with its title and headings. */
function strengthOf(corpus: Rarity, query: QueryProfile, { doc, start, end, path = [] }: Place) {
  const rarityIn = (text: string) => {
    const { terms } = buildTermBag(text).bag;
    const found = new Map<number, number>();
    for (const { key, weight, conceptId } of query.terms) {
      if (!terms.has(key)) continue;
      const exact = corpus.docTermIdf.get(query.conceptKeys[conceptId]!) ?? Infinity;
      found.set(conceptId, Math.max(found.get(conceptId) ?? 0, weight * Math.min(exact, corpus.docTermIdf.get(key) ?? corpus.defaultDocIdf)));
    }
    return found;
  };
  const above = rarityIn([doc.title, ...path].join('\n'));
  return Math.max(...doc.text.slice(start, end).split(/\n+|(?<=[.!?])\s+/).map((part) => {
    const together = rarityIn(part);
    for (const [id, value] of above) together.set(id, Math.max(value, together.get(id) ?? 0));
    return [...together.values()].reduce((sum, value) => sum + value, 0);
  }));
}

/**
 * Of what a long question finds, what is not far weaker than the best, strongest first. Otherwise records that share
 * a few everyday words with it fill every place, and a small model loses the right one among them.
 * Records of one name that the question uses stay or go together, as nothing says which of them is meant.
 * `beside` are others already found, which set the measure too. A short question keeps its order.
 * A query that also takes `weaker` ones gets all of them, for a model with room to spare.
 */
export function strongest<Item extends Place>(corpus: Rarity, query: QueryProfile, ranked: Item[], beside: readonly Place[] = []): Item[] {
  if (!isLong(query) || query.weaker) return ranked;
  const read = ranked.slice(0, READ).map((item, index) => ({ item, index, strength: strengthOf(corpus, query, item) }));
  const best = Math.max(0, ...read.map(({ strength }) => strength), ...beside.map((item) => strengthOf(corpus, query, item)));
  const strong = ({ strength }: { strength: number }) => strength >= best * CUT;
  const names = new Set(read.filter((entry) => strong(entry) && named(query, entry.item.doc.titleTerms)).map(({ item }) => item.doc.title));
  return read.filter((entry) => strong(entry) || names.has(entry.item.doc.title)).sort((a, b) => b.strength - a.strength || a.index - b.index).map(({ item }) => item);
}
