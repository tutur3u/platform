import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { MessageKey } from '../../i18n/en';
import { en } from '../texts/lumen-rows';
import { askLumen, LUMEN_KEY, readWords } from './lumen-calls';

/**
 * The sentence for a change that failed. Null when the person said no, or when
 * a box of the app has told already what became of it.
 */
export function changeWords(code: string): MessageKey | null {
  if (code === 'cancelled' || code === 'told') return null;
  const own = `lumenRows.change.${code}`;
  if (Object.hasOwn(en, own)) return own as MessageKey;
  // What holds for Lumen as a whole has its sentence. Any other code is about
  // the change, and never about a list that couldn't be loaded.
  const read = readWords(code);
  return read === 'lumenRows.code.failed' ? 'lumenRows.change.failed' : read;
}

/**
 * One change at a time, sent once. Then the page reads again what is so. True
 * means that the change is made.
 */
export function useLumenChange() {
  const client = useQueryClient();
  const busy = useRef(false);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  /** What to say of a change that worked. */
  const [done, setDone] = useState<MessageKey | null>(null);
  async function change(
    name: string,
    values: object,
    words: {
      /** When it isn't known whether it worked. */
      unknown?: MessageKey;
      done?: MessageKey;
      /** After a no, which is no problem. */
      cancelled?: MessageKey;
    } = {}
  ): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setIsBusy(true);
    setProblem(null);
    setDone(null);
    const answer = await askLumen(name, values, 'unknown');
    const code = 'code' in answer ? answer.code : null;
    // What a page said while this one ran is over, also after a failure.
    setDone(null);
    // Said before the list is read again, which may take long or fail.
    if (!code) setDone(words.done ?? null);
    else if (code === 'unknown')
      setProblem(words.unknown ?? 'lumenRows.change.unknown');
    else if (code === 'cancelled') setDone(words.cancelled ?? null);
    else setProblem(changeWords(code));
    await client.invalidateQueries({ queryKey: LUMEN_KEY });
    busy.current = false;
    setIsBusy(false);
    return !code;
  }
  return { isBusy, problem, setProblem, done, setDone, change };
}
export type LumenChanging = ReturnType<typeof useLumenChange>;
