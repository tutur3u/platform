import type { Store } from '../db/store';
import type { ChosenBuiltin } from '../studio/builtin';
import type { ChatObservation, ChatThread } from './types';

interface Draft {
  thread: ChatThread;
  revision: string;
  selected: ChatObservation['studio'];
  builtin?: ChosenBuiltin;
}

// Shared by chat and Studio for this workspace only. Never store composer text.
const pending = new WeakMap<Store, Map<string, Draft>>();

export function drafts(store: Store) {
  let entries = pending.get(store);
  if (!entries) {
    entries = new Map();
    pending.set(store, entries);
  }
  return entries;
}
