import { createKeptDraft } from '../../lib/kept-draft';
import type { RecordData } from '../../types';

/** What somebody typed about one record and has not saved yet. */
export type Draft = {
  collectionId: string;
  /** Null for a new record. */
  id: string | null;
  /** What the record held when the form opened. Empty for a new one. */
  base: RecordData;
  /** Only the fields that were touched. */
  typed: RecordData;
};

export const isTouched = (draft: Draft): boolean =>
  Object.keys(draft.typed).length > 0;
export const recordDraft = createKeptDraft(isTouched);
