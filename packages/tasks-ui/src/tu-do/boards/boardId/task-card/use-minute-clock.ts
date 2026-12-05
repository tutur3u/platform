'use client';

import { useState, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let currentMinute = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    currentMinute = Date.now();
    timer = setInterval(() => {
      currentMinute = Date.now();
      for (const notify of listeners) notify();
    }, 60_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const subscribeNever = () => () => undefined;
const getCurrentMinute = () => currentMinute;
const getServerMinute = () => null;

/**
 * One shared clock that ticks every minute, so a card's overdue state follows
 * the time while the board stays open. Only enabled callers subscribe, which
 * keeps cards without an open due date from re-rendering. A null snapshot
 * gives SSR and hydration the same clock-independent presentation.
 */
export function useMinuteClock(enabled: boolean): number | null {
  const [mountedAt] = useState(() => Date.now());
  return useSyncExternalStore<number | null>(
    enabled ? subscribe : subscribeNever,
    enabled ? getCurrentMinute : () => mountedAt,
    getServerMinute
  );
}
