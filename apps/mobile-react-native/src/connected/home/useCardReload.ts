import { useCallback, useEffect, useRef } from 'react';
import { type ReloadOptions, useReload } from '../shell/useReload';

export const CARD_GAP_MS = 2_000;

/**
 * `useReload` for one of several cards on a page. The cards load together when
 * the page opens and when the person pulls. By themselves they take turns, so
 * that not all of them ask the server at the same moment.
 */
export function useCardReload(
  load: () => Promise<unknown>,
  turn: number,
  options?: ReloadOptions
) {
  const opened = useRef(false);
  const goNow = useRef<(() => void) | null>(null);
  const closed = useRef(false);

  const { refreshing, refresh: pull } = useReload(async () => {
    if (opened.current && turn > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, turn * CARD_GAP_MS);
        goNow.current = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      goNow.current = null;
    }
    opened.current = true;
    if (!closed.current) await load();
  }, options);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      goNow.current?.();
    };
  }, []);

  const refresh = useCallback(() => {
    pull();
    goNow.current?.();
  }, [pull]);

  return { refreshing, refresh };
}
