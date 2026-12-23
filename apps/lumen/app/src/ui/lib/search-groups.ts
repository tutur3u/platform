import { type Query, rank } from '../../find/match';

export interface Searchable {
  label: string;
  /** Other words that find it. */
  words?: string;
  /** Found by the server, or shown after what it found. */
  rank?: number;
}

/** The groups with something that matches, the best match first. Groups that match equally well keep their order. */
export function matchGroups<T extends Searchable, G extends { items: T[] }>(groups: G[], query: Query): G[] {
  return groups.map((group) => {
    const items = group.items.flatMap((item) => {
      const at = item.rank ?? rank(query, item.label, item.words);
      return at === undefined ? [] : [{ item, at }];
    }).sort((a, b) => a.at - b.at);
    return { group: { ...group, items: items.map(({ item }) => item) }, at: items[0]?.at ?? Infinity };
  }).filter(({ group }) => group.items.length).sort((a, b) => a.at - b.at).map(({ group }) => group);
}
