import { useSyncExternalStore } from 'react';
import { RAW_MAX_BYTES } from '../../data/raw-types';
import { kindOf } from '../../mind/import-states';
import { ApiError } from '../api';
import { addFile, noteFile } from '../mind-api';
import type { Group, GroupFile } from './dropped-items';
import { showWork } from './own-work';

/** How far one folder is whose files are added one after another. */
export interface Adding { name?: string; total: number; done: number; added: number; unread: number; current: string | null }
export interface Added { added: number; unread: { name: string; error: unknown }[]; cut: string[]; stopped: boolean }

// Outside of any page, so looking at another one does not end it.
let state: Adding[] = [];
let stop: AbortController | undefined;
let running = 0;
let last: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();
const show = (next: Adding[]) => {
  state = next;
  for (const listener of listeners) listener();
  const at = next.findIndex(({ done, total }) => done < total);
  showWork('add', next.flatMap(({ name, done, total, current }, index) => done < total ? [{ id: `add:${index}`, kind: 'add', state: index === at ? 'working' : 'waiting', name, done, total, unit: 'files',
    ...(index === at ? current && { current } : { why: 'turn' }), can: ['stop'] }] : []), stopAdding);
};
const NONE: Adding[] = [];
export const useAdding = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => state, () => NONE);
export const stopAdding = () => stop?.abort();

const LOST = new Set(['offline', 'unauthorized', 'workspace_deleted']);
/** Files over the limit, and sound and video in a folder, are only noted and never sent. One that was dropped by itself is kept. */
const unsendable = (file: File, path?: string) => file.size > RAW_MAX_BYTES || (path !== undefined && kindOf(file.name) === 'media');

/** Adds the files of every group, in order, and says after each that it is done with it. Another drop meanwhile goes on behind this one. */
export async function addGroups(groups: Group[], through: (file: GroupFile) => void = () => {}): Promise<Added> {
  const result: Added = { added: 0, unread: [], cut: [], stopped: false };
  const waiting = groups.filter((group) => group.files.length);
  if (!waiting.length) return result;
  stop ??= new AbortController();
  const { signal } = stop;
  const own = waiting.map((group): Adding => ({ name: group.name, total: group.files.length, done: 0, added: 0, unread: 0, current: null }));
  running += 1;
  show([...state, ...own]);
  const before = last;
  let finished!: () => void;
  last = new Promise<void>((resolve) => { finished = resolve; });
  try {
    await before;
    for (const [index, group] of waiting.entries()) {
      let row = own[index]!;
      const change = (part: Partial<Adding>) => { const next = { ...row, ...part }; show(state.map((item) => item === row ? next : item)); row = next; };
      for (const item of group.files) {
        const { file, path } = item;
        if (signal.aborted) { result.stopped = true; break; }
        const name = path ?? file!.name;
        change({ current: name });
        try {
          const { cut } = file && !unsendable(file, path) ? await addFile(file, path) : await noteFile(name, file?.size ?? 0);
          if (cut) result.cut.push(name);
          result.added += 1;
          change({ done: row.done + 1, added: row.added + 1 });
        } catch (error) {
          // Without a connection or a session nothing else would arrive either.
          if (!(error instanceof ApiError) || LOST.has(error.code)) throw error;
          result.unread.push({ name, error });
          change({ done: row.done + 1, unread: row.unread + 1 });
        }
        through(item);
      }
      change({ current: null });
    }
    return result;
  } finally {
    finished();
    running -= 1;
    if (!running) { stop = undefined; show([]); }
  }
}
