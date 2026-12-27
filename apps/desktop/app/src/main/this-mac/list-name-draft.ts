import { RESTORE_LOCAL_DRAFTS } from '../draft-restoration.ts';
import { randomUUID } from 'node:crypto';
import { meta, setMeta } from './database.ts';
import { isId, LONGEST } from './fields.ts';
import type { Store } from './store.ts';

// Proposal only. No page call or startup hook until recovery and backup
// handling are approved. Only an already open encrypted planner may own it.
const SLOT = 'task_list_name_v1';
export type ListNameDraft = {
  list: string | null;
  original: string;
  text: string;
  phase: 'editing' | 'waiting' | 'refused';
};
type Snapshot = { revision: string; draft: ListNameDraft | null };

function valid(value: unknown): value is ListNameDraft {
  if (!value || typeof value !== 'object') return false;
  const d = value as Partial<ListNameDraft>;
  return (
    Object.keys(d).sort().join() === 'list,original,phase,text' &&
    (d.list === null ? d.original === '' : isId(d.list)) &&
    typeof d.original === 'string' &&
    d.original.length <= LONGEST.listName &&
    typeof d.text === 'string' &&
    d.text.length <= 4096 &&
    (d.phase === 'editing' || d.phase === 'waiting' || d.phase === 'refused')
  );
}

function read(store: Store): Snapshot {
  const raw = meta(store.db, SLOT);
  if (raw === null) return { revision: '', draft: null };
  let value: Snapshot;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Unreadable list draft');
  }
  if (
    !value ||
    Object.keys(value).sort().join() !== 'draft,revision' ||
    !isId(value.revision) ||
    (value.draft !== null && !valid(value.draft))
  )
    throw new Error('Invalid list draft');
  return value;
}

/** Reopen as a suggestion only. A pending write might already have landed.
 * Never replay it, guess a list by name, or apply to a different planner. */
export function listNameDraft(store: Store, enabled = RESTORE_LOCAL_DRAFTS) {
  if (!enabled) return undefined;
  const snapshot = read(store);
  return {
    draft: snapshot.draft,
    replace(current: Store | null, next: ListNameDraft | null): boolean {
      if (current !== store || (next !== null && !valid(next))) return false;
      return store.db.transaction(() => {
        if (read(store).revision !== snapshot.revision) return false;
        // Clearing retains a revision so an earlier empty editor cannot win.
        setMeta(
          store.db,
          SLOT,
          JSON.stringify({ revision: randomUUID(), draft: next })
        );
        return true;
      })();
    },
  };
}
