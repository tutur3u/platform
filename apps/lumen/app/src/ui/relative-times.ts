import { useSyncExternalStore } from 'react';
import { readPreference, writePreference } from './preferences';

const KEY = 'lumen.relativeTimes';
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function listen(listener: () => void) {
  listeners.add(listener);
  // One clock for every date on screen, so "today" is still right after midnight.
  timer ??= setInterval(() => { for (const each of [...listeners]) each(); }, 60_000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { clearInterval(timer); timer = undefined; }
  };
}

/** Whether dates also say how long ago they are. On until the person turns it off. */
export const relativeTimes = () => readPreference(KEY) !== 'false';

export function setRelativeTimes(on: boolean) {
  writePreference(KEY, String(on));
  for (const listener of [...listeners]) listener();
}

export const useRelativeTimes = () => useSyncExternalStore(listen, relativeTimes, () => true);
/** The current minute. Reading it redraws a date as time passes. */
export const useMinute = () => useSyncExternalStore(listen, () => Math.floor(Date.now() / 60_000), () => 0);
