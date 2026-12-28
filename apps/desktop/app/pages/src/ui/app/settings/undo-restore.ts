import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import {
  type Changes,
  changesOf,
  type Now,
  stillToUndo,
} from './look-defaults';

/**
 * The message after everything was restored, with the way back. It goes with the
 * next change, and as soon as nobody can see the page, for example at the lock.
 */
export function useRestored(
  now: Now | undefined,
  choose: (given: Changes[number]['was']) => void
) {
  const latest = useRef(now);
  const open = useRef<{ id: string | number; isDone: boolean } | null>(null);
  const close = () => {
    if (open.current) toast.dismiss(open.current.id);
    open.current = null;
  };
  const differs = now !== undefined && changesOf(now).length > 0;
  useEffect(() => {
    latest.current = now;
  });
  useEffect(() => {
    if (!open.current) return;
    if (!differs) open.current.isDone = true;
    else if (open.current.isDone) close();
  }, [differs]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') close();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      close();
    };
  }, []);

  return (changes: Changes, words: { done: string; undo: string }) => {
    close();
    const id = toast(words.done, {
      duration: 10_000,
      action: {
        label: words.undo,
        onClick: () => {
          open.current = null;
          if (!latest.current) return;
          for (const { was } of stillToUndo(changes, latest.current))
            choose(was);
        },
      },
    });
    open.current = { id, isDone: false };
  };
}
