import type { Graph } from '../types';

/** A connection the graph proposes from words two record titles share. It is never saved. */
export interface SuggestedEdge {
  source: string;
  target: string;
  /** The shared title words, most distinctive first. */
  words: string[];
}

export const SUGGESTION_LIMITS = {
  /** Most suggestions per record, so a hub does not turn into a star of guesses. */
  perNode: 3,
  /** Most suggestions in one view. */
  total: 240,
  /** A word in more titles than this says little about any pair, and pairs grow with its square. */
  maxTitles: 24,
  /** A word in more than this share of titles is too common to suggest anything. */
  maxShare: 0.25,
} as const;

const STOP = new Set([
  'and', 'are', 'but', 'for', 'from', 'has', 'have', 'into', 'its', 'not', 'of', 'the', 'this', 'that', 'with', 'was', 'were', 'you', 'your',
  'các', 'cho', 'của', 'được', 'không', 'này', 'những', 'trong', 'với', 'và', 'là', 'một',
]);

/** Distinct words of a title: letters or digits, lower case, at least three characters, no common words. */
export function titleWords(title: string): string[] {
  const words = title.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words.filter((word) => word.length >= 3 && !STOP.has(word) && !/^\d{1,3}$/.test(word)))];
}

/**
 * Pairs of records whose titles share a distinctive word and that are not linked yet. Rarer words
 * weigh more. The result is bounded per record and in total, and the same graph gives the same
 * suggestions; it reads only the titles already loaded and writes nothing.
 */
export function suggestConnections(graph: Pick<Graph, 'nodes' | 'edges'>): SuggestedEdge[] {
  const count = graph.nodes.length;
  if (count < 2) return [];
  const linked = new Set<string>();
  for (const edge of graph.edges) {
    linked.add(`${edge.source}\u0000${edge.target}`);
    linked.add(`${edge.target}\u0000${edge.source}`);
  }
  const holders = new Map<string, string[]>();
  for (const node of graph.nodes) {
    for (const word of titleWords(node.title)) {
      const list = holders.get(word);
      if (list) list.push(node.id);
      else holders.set(word, [node.id]);
    }
  }
  const ceiling = Math.max(2, Math.min(SUGGESTION_LIMITS.maxTitles, Math.floor(count * SUGGESTION_LIMITS.maxShare)));
  const pairs = new Map<string, { source: string; target: string; score: number; words: { word: string; weight: number }[] }>();
  for (const [word, ids] of holders) {
    if (ids.length < 2 || ids.length > ceiling) continue;
    const weight = Math.log((count + 1) / ids.length);
    const sorted = [...ids].sort();
    sorted.forEach((source, left) => {
      for (const target of sorted.slice(left + 1)) {
        const key = `${source}\u0000${target}`;
        if (source === target || linked.has(key)) continue;
        const pair = pairs.get(key) ?? { source, target, score: 0, words: [] as { word: string; weight: number }[] };
        pair.score += weight;
        pair.words.push({ word, weight });
        pairs.set(key, pair);
      }
    });
  }
  const ranked = [...pairs.values()].sort(
    (a, b) => b.score - a.score || a.source.localeCompare(b.source) || a.target.localeCompare(b.target)
  );
  const used = new Map<string, number>();
  const result: SuggestedEdge[] = [];
  for (const pair of ranked) {
    if (result.length >= SUGGESTION_LIMITS.total) break;
    if ((used.get(pair.source) ?? 0) >= SUGGESTION_LIMITS.perNode || (used.get(pair.target) ?? 0) >= SUGGESTION_LIMITS.perNode) continue;
    used.set(pair.source, (used.get(pair.source) ?? 0) + 1);
    used.set(pair.target, (used.get(pair.target) ?? 0) + 1);
    result.push({
      source: pair.source,
      target: pair.target,
      words: pair.words.sort((a, b) => b.weight - a.weight || a.word.localeCompare(b.word)).map((item) => item.word),
    });
  }
  return result;
}
