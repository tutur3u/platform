import { useSyncExternalStore } from 'react';
import type { RecordData, RecordValue } from '../types';
import { sameValue } from './record-values';

/** What someone typed but did not save, and the value each field had when they began. */
export interface RecordDraft { values: RecordData; base: RecordData }

const NONE: RecordDraft = { values: {}, base: {} };

/**
 * Unsaved text by record, kept while Lumen is open, so closing a panel or opening another record
 * loses nothing. It stays in memory on purpose: record text is never written outside the database.
 */
export class RecordDrafts {
  private readonly drafts = new Map<string, RecordDraft>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Whether anything typed is still waiting to be saved. */
  get waiting() { return this.drafts.size > 0; }

  get(id: string): RecordDraft { return this.drafts.get(id) ?? NONE; }

  /** Keeps one typed value. Typing the saved value again leaves nothing to save. */
  type(id: string, key: string, value: RecordValue, saved: RecordValue | undefined) {
    const { values, base } = this.get(id);
    if (sameValue(value, saved)) return this.drop(id, [key]);
    this.put(id, { values: { ...values, [key]: value }, base: key in base ? base : { ...base, [key]: saved ?? null } });
  }

  /** Forgets these fields, or everything. With `sent`, a field typed in again since stays. */
  drop(id: string, keys = Object.keys(this.get(id).values), sent?: RecordData) {
    const { values, base } = this.get(id);
    const gone = new Set(keys.filter((key) => !sent || sameValue(values[key], sent[key])));
    const kept = (data: RecordData) => Object.fromEntries(Object.entries(data).filter(([key]) => !gone.has(key)));
    this.put(id, { values: kept(values), base: kept(base) });
  }

  put(id: string, draft: RecordDraft) {
    if (Object.keys(draft.values).length) this.drafts.set(id, draft);
    else this.drafts.delete(id);
    for (const listener of this.listeners) listener();
  }
}

/** Fields that got another value while someone was typing in them. */
export const conflicts = (draft: RecordDraft, saved: RecordData) => Object.keys(draft.values).filter((key) =>
  !sameValue(draft.base[key], saved[key]) && !sameValue(draft.values[key], saved[key]));

export const recordDrafts = new RecordDrafts();

const typing = new Set<symbol>();
/** Says that text is being typed somewhere that saves only when it is left. Returns how to say it no longer is. */
export function holdLeaving() {
  const key = Symbol();
  typing.add(key);
  return () => { typing.delete(key); };
}

/** Text that would be lost asks before the page goes away: on closing, on quitting and on opening another project. */
export function guardLeaving(page: Pick<EventTarget, 'addEventListener'>, drafts = recordDrafts) {
  page.addEventListener('beforeunload', (event) => { if (drafts.waiting || typing.size) event.preventDefault(); });
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') guardLeaving(window);

export const useRecordDraft = (id: string) => useSyncExternalStore(recordDrafts.subscribe, () => recordDrafts.get(id));
