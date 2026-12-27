const memories = new Set<{ clear(): void }>();

/** Marks a cache of this page that holds words of records, so it is emptied when one is deleted for good. */
export function holdsWords<T extends { clear(): void }>(memory: T) {
  memories.add(memory);
  return memory;
}

export const emptyWords = () => { for (const memory of memories) memory.clear(); };
