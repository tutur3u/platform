'use client';
import { useCallback, useSyncExternalStore } from 'react';
import {
  type CallSoundCue,
  type CallSoundPrefs,
  DEFAULT_CALL_SOUND_PREFS,
  parseCallSoundPrefs,
} from '../lib/call-sounds';

/** Per-device preference, stored like the other Meet call preferences. */
export const CALL_SOUND_PREFS_KEY = 'tuturuuu.meet.call-sounds.v1';

const listeners = new Set<() => void>();
let cached: { raw: string | null; prefs: CallSoundPrefs } | null = null;

function readRaw() {
  try {
    return window.localStorage.getItem(CALL_SOUND_PREFS_KEY);
  } catch {
    return null;
  }
}

function snapshot() {
  const raw = readRaw();
  if (cached?.raw !== raw) cached = { raw, prefs: parseCallSoundPrefs(raw) };
  return cached.prefs;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CALL_SOUND_PREFS_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function write(prefs: CallSoundPrefs) {
  const raw = JSON.stringify(prefs);
  try {
    window.localStorage.setItem(CALL_SOUND_PREFS_KEY, raw);
    cached = { raw, prefs };
  } catch {
    // Storage can be blocked; keep the choice for this page instead.
    cached = { raw: readRaw(), prefs };
  }
  for (const listener of listeners) listener();
}

export function useCallSoundPrefs() {
  const prefs = useSyncExternalStore(
    subscribe,
    snapshot,
    () => DEFAULT_CALL_SOUND_PREFS
  );
  const setEnabled = useCallback(
    (enabled: boolean) => write({ ...snapshot(), enabled }),
    []
  );
  const setCue = useCallback((cue: CallSoundCue, on: boolean) => {
    const current = snapshot();
    write({ ...current, cues: { ...current.cues, [cue]: on } });
  }, []);
  const setLargeRoomPresence = useCallback(
    (largeRoomPresence: boolean) => write({ ...snapshot(), largeRoomPresence }),
    []
  );
  return { prefs, setEnabled, setCue, setLargeRoomPresence };
}

export type CallSoundPrefsControls = ReturnType<typeof useCallSoundPrefs>;
