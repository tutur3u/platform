/** Two texts are nearly the same when they share this much of their words. */
const NEARLY_SAME = 0.9;
/** Of the places, while others still wait. A year of monthly bills, which say the same but for their numbers, fits in 20. */
const SHARE = 2 / 3;

/**
 * Takes up to `limit` items, best first, so that nearly identical ones hold about two thirds of the places at most
 * and a copy waits until everything else had its turn. Small models get only the first few, so this holds from the start.
 */
export function spread<T>(ranked: readonly T[], limit: number, text: (item: T) => string): T[] {
  if (ranked.length < 2 || limit < 2) return ranked.slice(0, limit);
  const kinds: { words: Set<string>; taken: number }[] = [];
  const read: { kind: number; copy: boolean }[] = [];
  const seen = new Set<string>();
  // Texts are only read as far down as places are left to fill.
  const at = (index: number) => {
    const known = read[index];
    if (known) return known;
    const all = new Set(text(ranked[index]!).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
    const key = [...all].join(' ');
    // Weekly notes with another number and date in each are still the same kind of note.
    const words = new Set([...all].filter((word) => !/\p{N}/u.test(word)));
    let kind = kinds.findIndex((other) => alike(words, other.words));
    if (kind < 0) kind = kinds.push({ words, taken: 0 }) - 1;
    const item = { kind, copy: seen.has(key) };
    seen.add(key);
    return (read[index] = item);
  };

  const chosen: T[] = [];
  const waiting = ranked.map((_, index) => index);
  while (chosen.length < limit && waiting.length) {
    const most = Math.max(2, Math.floor(chosen.length * SHARE) + 1);
    let next = waiting.findIndex((index) => { const { kind, copy } = at(index); return !copy && kinds[kind]!.taken < most; });
    if (next < 0) next = Math.max(0, waiting.findIndex((index) => !at(index).copy));
    const [index] = waiting.splice(next, 1);
    kinds[at(index!).kind]!.taken += 1;
    chosen.push(ranked[index!]!);
  }
  return chosen;
}

function alike(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size < large.size * NEARLY_SAME) return false;
  let shared = 0;
  for (const word of small) if (large.has(word)) shared += 1;
  return shared >= (small.size + large.size - shared) * NEARLY_SAME;
}
