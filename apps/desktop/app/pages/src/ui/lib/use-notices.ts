import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { onClear } from '../this-mac';

/** What became of the last change. */
export type Notice = { text: string; isProblem?: boolean };
/** A change that can still be taken back, and what says so. */
export type Way<Undo> = {
  text: string;
  undo: Undo;
  /** When it stops working, if it does. */
  until?: number;
};

/**
 * What a page says of its changes, and apart from it what can still be undone:
 * another sentence, or a form that opens, never takes Undo away. Both hold fixed
 * sentences and ids, so they may outlast a lock. Another account ends them.
 */
export function useNotices<Undo>() {
  const [notice, say] = useState<Notice>();
  const [ways, setWays] = useState<readonly Way<Undo>[]>([]);
  const account = useRef(0);
  useLayoutEffect(
    () =>
      onClear((reason) => {
        if (reason !== 'account') return;
        account.current += 1;
        say(undefined);
        setWays([]);
      }),
    []
  );
  /** Called before something is sent. What it gives says whether the answer still counts. */
  const begin = useCallback(() => {
    const now = account.current;
    return () => account.current === now;
  }, []);
  const offer = useCallback(
    (way: Way<Undo>) => setWays((all) => [...all, way]),
    []
  );
  const drop = useCallback(
    (undo: Undo) => setWays((all) => all.filter((way) => way.undo !== undo)),
    []
  );
  /** The last one first, as with every Undo. */
  return { notice, last: ways.at(-1), begin, say, offer, drop };
}
export type Notices<Undo> = ReturnType<typeof useNotices<Undo>>;
