import type { PlacedNode } from './graph-layout';
import { titleWords } from './graph-suggestions';

type Pair = { source: string; target: string };
type Member = PlacedNode;

export interface GraphArea {
  members: Member[];
  children: GraphArea[];
  /** Only repeated terms from member titles. A collection or example supplies the fallback. */
  topic?: string;
  collections: Map<string, number>;
  links: number;
  suggestions: number;
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byTitle = (a: Member, b: Member) =>
  compare(a.collectionId, b.collectionId) || compare(a.title, b.title) || compare(a.id, b.id);

function terms(title: string) {
  // Keep the amount of work independent of long text fields used as titles.
  const prefix = title.slice(0, 256).normalize('NFKC');
  const words = new Set(titleWords(prefix).filter((word) => /\p{L}/u.test(word)));
  const labels = new Map<string, string>();
  let previous: RegExpMatchArray | undefined;
  for (const match of prefix.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0];
    if (!words.has(token.toLowerCase())) {
      previous = undefined;
      continue;
    }
    labels.set(token.toLowerCase(), token);
    if (previous && /^\s+$/u.test(prefix.slice(previous.index! + previous[0].length, match.index))) {
      const phrase = previous[0] + ' ' + token;
      labels.set(phrase.toLowerCase(), phrase);
    }
    previous = match;
  }
  return labels;
}

/** Coarsen saved links first, then proposals and shared titles. None of these groups creates a link. */
export function buildAreas(nodes: Member[], links: Pair[], suggestions: Pair[]): GraphArea {
  const labels = new Map(nodes.map((node) => [node.id, terms(node.title)]));
  const frequencies = new Map<string, number>();
  for (const words of labels.values()) {
    for (const word of words.keys()) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
  }

  function group(members: Member[], saved: Pair[], proposed: Pair[]): GraphArea {
    const collections = new Map<string, number>();
    const holders = new Map<string, Member[]>();
    for (const member of members) {
      collections.set(member.collectionId, (collections.get(member.collectionId) ?? 0) + 1);
      if (members.length === 1) continue;
      for (const word of labels.get(member.id)!.keys()) {
        const list = holders.get(word);
        if (list) list.push(member);
        else holders.set(word, [member]);
      }
    }
    const signals = [...holders].filter(([, list]) => list.length > 1);
    const strength = (word: string, count: number) =>
      count * Math.log(1 + nodes.length / frequencies.get(word)!) * (word.includes(' ') ? 1.2 : 1);
    const best = signals.filter(([word, list]) => list.length >= members.length * 0.4 &&
      frequencies.get(word)! < nodes.length * 0.85)
      .sort(([a, left], [b, right]) => strength(b, right.length) - strength(a, left.length) || compare(a, b))[0];
    const area: GraphArea = {
      members, collections, links: saved.length, suggestions: proposed.length, children: [],
      topic: best && labels.get(best[1][0]!.id)?.get(best[0]),
    };
    if (members.length <= 1) return area;
    if (members.length <= 8) {
      area.children = members.map((member) => group([member], [], []));
      return area;
    }

    // Keep at least four regions, even in a single giant connected component.
    const limit = Math.min(Math.ceil(members.length / 4), Math.floor((members.length - 1) / 3));
    const buckets = new Map(members.map((member) => [member.id, [member]]));
    function join(a: string, b: string) {
      const left = buckets.get(a)!;
      const right = buckets.get(b)!;
      if (left === right) return true;
      if (left.length + right.length > limit) return false;
      const [big, small] = left.length >= right.length ? [left, right] : [right, left];
      big.push(...small);
      for (const item of small) buckets.set(item.id, big);
      return true;
    }
    for (const edge of [...saved, ...proposed]) join(edge.source, edge.target);
    // Rare phrases are more useful than a prefix common to every record.
    signals.sort(([a, left], [b, right]) => left.length - right.length || compare(a, b));
    for (const [, list] of signals) {
      if (list.length > members.length / 2) continue;
      let first = list[0]!;
      for (const item of list) if (!join(first.id, item.id)) first = item;
    }
    // Pack small remainders in collection/title order. These are browsing ranges,
    // not evidence that the records have a relationship.
    const groups: Member[][] = [];
    const chunks = [...new Set(buckets.values())];
    let remaining = members.length;
    for (const chunk of chunks) {
      const previous = groups.at(-1);
      const target = Math.ceil((remaining + (previous?.length ?? 0)) / Math.max(1, 7 - groups.length));
      if (previous && previous.length + chunk.length <= limit && (previous.length < target || groups.length >= 6)) {
        previous.push(...chunk);
      } else groups.push([...chunk]);
      remaining -= chunk.length;
    }
    // Whole clusters may leave gaps. Merge the smallest until every level fits.
    while (groups.length > 6) {
      groups.sort((a, b) => b.length - a.length);
      const tail = groups.pop()!;
      groups.at(-1)!.push(...tail);
    }
    groups.sort((a, b) => byTitle(a[0]!, b[0]!));
    area.children = groups.map((items) => {
      const ids = new Set(items.map((member) => member.id));
      const inside = (edge: Pair) => ids.has(edge.source) && ids.has(edge.target);
      return group(items.sort(byTitle), saved.filter(inside), proposed.filter(inside));
    });
    // Show title ranges where a shared topic cannot distinguish siblings.
    const topics = new Map<string, number>();
    for (const child of area.children) {
      const topic = child.topic?.toLowerCase();
      if (topic) topics.set(topic, (topics.get(topic) ?? 0) + 1);
    }
    for (const child of area.children) {
      if (child.topic && topics.get(child.topic.toLowerCase())! > 1) child.topic = undefined;
    }
    return area;
  }

  const sortedPairs = (pairs: Pair[]) => [...pairs].sort((a, b) => compare(a.source, b.source) || compare(a.target, b.target));
  return group([...nodes].sort(byTitle), sortedPairs(links), sortedPairs(suggestions));
}
