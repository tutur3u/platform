'use client';

import { useEffect, useSyncExternalStore } from 'react';

/** Where a prepared Mira prompt opens: room chat or this person's tutor. */
export type MiraDraftTarget = 'room' | 'private';
type MiraDraft = { target: MiraDraftTarget; text: string; id: number };

let current: MiraDraft | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Prepares a Mira prompt in a composer without sending it; the person reads
 * and sends it themselves.
 */
export function requestMiraDraft(target: MiraDraftTarget, text: string) {
  current = { target, text, id: nextId++ };
  for (const listener of listeners) listener();
}

/** The composer for `target` takes the pending prompt once. */
export function useMiraDraftRequest(
  target: MiraDraftTarget,
  apply: (text: string) => void
) {
  const draft = useSyncExternalStore(
    subscribe,
    () => current,
    () => null
  );
  useEffect(() => {
    if (!draft || draft.target !== target) return;
    current = null;
    apply(draft.text);
  }, [draft, target, apply]);
}

/** Whether a draft for `target` is waiting, for panels that must switch to it. */
export function usePendingMiraDraft(target: MiraDraftTarget) {
  const draft = useSyncExternalStore(
    subscribe,
    () => current,
    () => null
  );
  return draft?.target === target ? draft.id : 0;
}
