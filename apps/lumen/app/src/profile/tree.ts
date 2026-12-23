/**
 * Items with those that are part of them right below, and how deep each one stands. Items beside each other keep their
 * order. One whose parent is not in the list stands by itself, and every item is there once, whatever it says about its parent.
 */
export function inTree<T>(items: readonly T[], idOf: (item: T) => string, parentOf: (item: T) => string | null | undefined): { item: T; depth: number }[] {
  const ids = new Set(items.map(idOf));
  const below = new Map<string | null, T[]>();
  for (const item of items) {
    const parent = parentOf(item);
    const at = parent && ids.has(parent) && parent !== idOf(item) ? parent : null;
    const list = below.get(at);
    if (list) list.push(item);
    else below.set(at, [item]);
  }
  const placed = new Set<string>();
  const out: { item: T; depth: number }[] = [];
  const place = (list: readonly T[], from: number) => {
    // A list of its own instead of calls inside calls, so a very long chain cannot be too deep.
    const waiting = [...list].reverse().map((item) => ({ item, depth: from }));
    while (waiting.length) {
      const next = waiting.pop()!;
      const id = idOf(next.item);
      if (placed.has(id)) continue;
      placed.add(id);
      out.push(next);
      for (const item of [...below.get(id) ?? []].reverse()) waiting.push({ item, depth: next.depth + 1 });
    }
  };
  place(below.get(null) ?? [], 0);
  for (const item of items) if (!placed.has(idOf(item))) place([item], 0);
  return out;
}

/** Everything that is part of one, directly or through others. */
export function partsOf(whole: string, links: Iterable<{ id: string; parent: string | null | undefined }>): Set<string> {
  const below = new Map<string, string[]>();
  for (const { id, parent } of links) {
    if (!parent) continue;
    const list = below.get(parent);
    if (list) list.push(id);
    else below.set(parent, [id]);
  }
  const found = new Set<string>();
  for (let next = [whole]; next.length;) next = next.flatMap((id) => below.get(id) ?? []).filter((id) => id !== whole && !found.has(id) && found.add(id));
  return found;
}
