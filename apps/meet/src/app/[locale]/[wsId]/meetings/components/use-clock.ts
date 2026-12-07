'use client';

import { useSyncExternalStore } from 'react';

/** How often the meetings home re-reads the time. */
export const CLOCK_TICK_MS = 30_000;

function subscribe(onTick: () => void) {
  const timer = setInterval(onTick, CLOCK_TICK_MS);
  return () => clearInterval(timer);
}

/** The current time, rounded down to the tick so renders stay stable. */
function readClock() {
  return Math.floor(Date.now() / CLOCK_TICK_MS) * CLOCK_TICK_MS;
}

/**
 * The current time in milliseconds, updated every tick, so a meeting gains
 * its Now badge and moves to Past on time without waiting for a refetch.
 * The server snapshot is 0; callers take the later of it and their data time.
 */
export function useClock() {
  return useSyncExternalStore(subscribe, readClock, () => 0);
}
