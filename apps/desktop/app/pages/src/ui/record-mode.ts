import { useMemo, useSyncExternalStore } from 'react';
import { type FrameSize, parseSize } from './lib/record-size';
import { readPreference, writePreference } from './preferences';

const KEY = 'lumen.recordSize';
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const tell = () => { for (const listener of [...listeners]) listener(); };

// Chosen since the page opened, so a choice also works where the browser keeps nothing.
let chosen: string | undefined;
const stored = () => chosen ?? readPreference(KEY);
// Full screen is for the record being read, not a way records open.
let full = false;

/** How records open everywhere: Explorer, Graph, search, links and Home. */
export function useRecordSize() {
  const text = useSyncExternalStore(listen, stored, () => null);
  return useMemo(() => parseSize(text), [text]);
}

export function setRecordSize(size: Partial<FrameSize>) {
  chosen = JSON.stringify({ ...parseSize(stored()), ...size });
  writePreference(KEY, chosen);
  tell();
}

export const useRecordFull = () => useSyncExternalStore(listen, () => full, () => false);

export function setRecordFull(on: boolean) {
  full = on;
  tell();
}
