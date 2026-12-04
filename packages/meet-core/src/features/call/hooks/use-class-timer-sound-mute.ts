'use client';
import { useCallback, useSyncExternalStore } from 'react';

/** Per-viewer choices, stored like the other Meet call preferences. */
export const CLASS_TIMER_SOUND_MUTE_KEY = 'tuturuuu.meet.class-timer-muted.v1';
export const CLASS_TIMER_COMPACT_KEY = 'tuturuuu.meet.class-timer-compact.v1';

/**
 * One on/off choice kept in localStorage for this viewer. Blocked storage
 * keeps the choice for this page instead.
 */
function createStoredFlag(key: string) {
  const listeners = new Set<() => void>();
  /** Set only when storage refused the last write. */
  let fallback: boolean | null = null;
  const snapshot = () => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? (fallback ?? false) : raw === '1';
    } catch {
      return fallback ?? false;
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) listener();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  };
  const write = (on: boolean) => {
    try {
      window.localStorage.setItem(key, on ? '1' : '0');
      fallback = null;
    } catch {
      // Storage can be blocked; `fallback` keeps the choice for this page.
      fallback = on;
    }
    for (const listener of listeners) listener();
  };
  return function useStoredFlag() {
    const on = useSyncExternalStore(subscribe, snapshot, () => false);
    const set = useCallback((next: boolean) => write(next), []);
    return [on, set] as const;
  };
}

const useMuteFlag = createStoredFlag(CLASS_TIMER_SOUND_MUTE_KEY);
const useCompactFlag = createStoredFlag(CLASS_TIMER_COMPACT_KEY);

/** Whether this viewer muted the room timer's sounds on this device. */
export function useClassTimerSoundMute() {
  const [muted, setMuted] = useMuteFlag();
  return { muted, setMuted };
}

/** Whether this viewer shrank the floating room timer on this device. */
export function useClassTimerCompact() {
  const [compact, setCompact] = useCompactFlag();
  return { compact, setCompact };
}
