import type { ChatScope } from '../chat/types';
import type { Store, StoredRecord } from '../db/store';
import { LumenError } from '../errors';
import type { OrganizationLens } from '../profile/lens';

/** gone: deleted, or never there. scope: the chat is about other records. organization: only about one the question leaves out. */
export type Refusal = 'gone' | 'scope' | 'organization';
/** What a question may read: the chat's own scope, and the organizations the question names. */
export interface Limits { scope?: ChatScope; lens?: Pick<OrganizationLens, 'out'> }

/**
 * The one check for a record that a question brings along by its id, such as one on the page behind the window or one of an
 * earlier turn. It reads the record as it is now, so ask again right before sending.
 */
export function recordFor(store: Store, id: string, { scope, lens }: Limits): StoredRecord | Refusal {
  let record: StoredRecord;
  try {
    record = store.getRecord(id);
    // Its dataset can be deleted too. Reading that whole would count its records, for each record that is checked.
    if (!store.db.query('SELECT 1 FROM collections WHERE id = ? AND deleted = 0').get(record.collectionId)) return 'gone';
  } catch (error) {
    if (error instanceof LumenError && error.code === 'not_found') return 'gone';
    throw error;
  }
  if (scope && scope.kind !== 'all' && !scope.ids.includes(scope.kind === 'records' ? id : record.collectionId)) return 'scope';
  return lens?.out(record) ? 'organization' : record;
}
