import type { Store } from '../db/store';
import type { ChatObservation, ChatThread } from './types';

interface Draft {
  thread: ChatThread;
  revision: string;
  selected: ChatObservation['studio'];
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
