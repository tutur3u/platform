import { useEffect, useRef } from 'react';
import type { ChatTurn } from '../../chat/types';
import { strayWords } from './ask-drafts';

/** Puts words into the message box that were written on a card which takes no answer any more. */
export function useStrayWords(thread: string | undefined, turns: readonly ChatTurn[] | undefined, busy: boolean, put: (words: string) => void) {
  const latest = useRef(put);
  latest.current = put;
  useEffect(() => {
    if (!thread || !turns || busy) return;
    const words = strayWords(thread, turns);
    if (words) latest.current(words);
  }, [thread, turns, busy]);
}
