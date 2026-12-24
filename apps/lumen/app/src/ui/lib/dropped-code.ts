import { useSyncExternalStore } from 'react';
import type { Group, GroupFile } from './dropped-items';

/** The code of one folder that was dropped in a browser. None of it was sent, and it is gone with the page unless the person says yes. */
export interface DroppedCode { id: string; name: string; files: GroupFile[]; /** Files that did not fit any more. */ over: number }

let waiting: readonly DroppedCode[] = [];
const listeners = new Set<() => void>();
const show = (next: readonly DroppedCode[]) => {
  waiting = next;
  for (const listener of listeners) listener();
};
const NONE: readonly DroppedCode[] = [];
export const useDroppedCode = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => waiting, () => NONE);
export const droppedCode = () => waiting;

/** Keeps the code of dropped folders until the person says whether it is read. Every drop is asked about by itself. */
export function askAboutCode(groups: readonly Group[]) {
  const more = groups.flatMap(({ name, code }) => name && code ? [{ id: crypto.randomUUID(), name, ...code }] : []);
  if (more.length) show([...waiting, ...more]);
}

/** Ends the question. What it was about is given back once, so two presses never add it twice. */
export function takeCode(id: string) {
  const found = waiting.find((item) => item.id === id);
  if (found) show(waiting.filter((item) => item !== found));
  return found;
}

/** It could not be added, so the question is there again. */
export const askAgain = (item: DroppedCode) => show([...waiting, item]);
