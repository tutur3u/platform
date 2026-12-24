/** What the browser does itself where it can. Browsers from before 2024 get the same in plain steps. See also `base64`. */
export function groupBy<Key, Item>(items: Iterable<Item>, keyOf: (item: Item, index: number) => Key): Map<Key, Item[]> {
  if (typeof Map.groupBy === 'function') return Map.groupBy(items, keyOf);
  const groups = new Map<Key, Item[]>();
  let index = 0;
  for (const item of items) {
    const key = keyOf(item, index++), group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  return groups;
}

/** Ends as soon as one of these does, for the same reason. */
export function anySignal(signals: AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const all = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) { all.abort(signal.reason); break; }
    signal.addEventListener('abort', () => all.abort(signal.reason), { once: true, signal: all.signal });
  }
  return all.signal;
}
