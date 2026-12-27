/** Work that is done in steps, so that the window still answers in between. */
export type Steps<T> = Generator<void, T, void>;

/** The longest it goes on without giving way, and the longest it works in all, in milliseconds. */
const MOST = { slice: 8, all: 30_000 } as const;
const OFTEN = 128;

/** Looking through the records took too long. What was found before stays. */
export class TooLong extends Error { constructor() { super('Looking for questions took too long'); } }

/** Does the steps of one look: a few milliseconds at a time, until they are done, stopped or have taken too long. */
export class Pace {
  private busy = 0;
  constructor(private readonly signal?: AbortSignal, private readonly most: number = MOST.all) {}

  async run<T>(steps: Steps<T>): Promise<T> {
    for (;;) {
      this.signal?.throwIfAborted();
      const start = performance.now();
      let turn = steps.next();
      while (!turn.done && performance.now() - start < MOST.slice) turn = steps.next();
      this.busy += performance.now() - start;
      if (turn.done) return turn.value;
      if (this.busy > this.most) throw new TooLong();
      await Bun.sleep(1);
    }
  }
}

/** All steps at once, for something small. */
export function atOnce<T>(steps: Steps<T>): T {
  for (;;) {
    const turn = steps.next();
    if (turn.done) return turn.value;
  }
}

export function* mapped<T, U>(items: readonly T[], make: (item: T, at: number) => U): Steps<U[]> {
  const made: U[] = [];
  for (const [at, item] of items.entries()) {
    if (at % OFTEN === OFTEN - 1) yield;
    made.push(make(item, at));
  }
  return made;
}

export function* grouped<T, K>(items: Iterable<T>, key: (item: T) => K): Steps<Map<K, T[]>> {
  const groups = new Map<K, T[]>();
  let count = 0;
  for (const item of items) {
    if (++count % OFTEN === 0) yield;
    const own = key(item);
    const group = groups.get(own);
    if (group) group.push(item); else groups.set(own, [item]);
  }
  return groups;
}
