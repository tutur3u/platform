import type { AskPerson } from './account-person.ts';

export type TurnsHost = {
  person: AskPerson;
  /** The person wants nothing to leave this Mac now. */
  isOffline(): boolean;
  clock?: () => number;
};

/** Null: it was refused, or the answer is no longer for this person. */
export type InTurn = <Answer>(
  isCurrent: () => boolean,
  run: (
    person: string,
    /** For a run with several requests: ask before each of them. */
    isStill: () => Promise<boolean>
  ) => Promise<Answer | null>
) => Promise<{ person: string; answer: Answer } | null>;

/**
 * One request at a time, so that the last choice wins, and each for the person
 * who is signed in and for nobody who comes after. Everything that makes its
 * own turns waits only for itself.
 */
export function accountTurns(
  { person: ask, isOffline, clock = Date.now }: TurnsHost,
  /** Far more than anybody clicks, but an end to a script gone wild. */
  rate: { most: number; within: number },
  /** Only for independent reads. accountWeb still serializes sign-in renewal. */
  mode: 'serial' | 'independent-reads' = 'serial'
): InTurn {
  let recent: number[] = [];
  let last: Promise<unknown> = Promise.resolve();
  return async (isCurrent, run) => {
    const now = clock();
    recent = recent.filter((at) => now - at < rate.within);
    if (recent.length >= rate.most) throw new Error('Too many requests');
    recent.push(now);
    const turn = async () => {
      const before = await ask();
      // Asked only now, because it may have waited for the one before.
      if (!before || !isCurrent() || isOffline()) return null;
      const { person } = before;
      const isStill = async () =>
        (await ask())?.person === person && isCurrent() && !isOffline();
      const answer = await run(person, isStill);
      const after = await ask();
      if (answer === null || after?.person !== person) return null;
      return { person, answer };
    };
    if (mode === 'independent-reads') return turn();
    const mine = last.then(turn, turn);
    last = mine.catch(() => {});
    return mine;
  };
}
