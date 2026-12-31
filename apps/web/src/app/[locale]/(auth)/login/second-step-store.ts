'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Whether the sign-in card is at its second step. The card owns that state;
 * the page heading sits outside the card and reads it here.
 */
let mounted = 0;
const listeners = new Set<() => void>();

function change(by: 1 | -1) {
  mounted += by;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Marks the second step as shown for as long as the caller is mounted. */
export function useMarkSecondStep() {
  useEffect(() => {
    change(1);
    return () => change(-1);
  }, []);
}

export function useSecondStepShown() {
  return useSyncExternalStore(
    subscribe,
    () => mounted > 0,
    () => false
  );
}
