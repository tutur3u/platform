import { useSyncExternalStore } from 'react';
import type { WorkAction, WorkJob } from '../../work/types';

type Own = { jobs: WorkJob[]; act?: (id: string, action: WorkAction) => void };
const owners = new Map<string, Own>();
const listeners = new Set<() => void>();
let all: WorkJob[] = [];

/** Work that only this window does, such as sending files. `owner` says all of its jobs each time, and none when it is done. */
export function showWork(owner: string, jobs: WorkJob[], act?: Own['act']) {
  if (jobs.length) owners.set(owner, { jobs, act }); else owners.delete(owner);
  all = [...owners.values()].flatMap((own) => own.jobs);
  for (const listener of listeners) listener();
}

/** Whether the job belongs to this window, so that Lumen itself need not be asked. */
export function actOnOwn(id: string, action: WorkAction) {
  for (const own of owners.values()) if (own.jobs.some((job) => job.id === id)) { own.act?.(id, action); return true; }
  return false;
}

const NONE: WorkJob[] = [];
export const useOwnWork = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => all, () => NONE);
