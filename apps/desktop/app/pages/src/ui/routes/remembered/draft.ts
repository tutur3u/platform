import { createKeptDraft } from '../../lib/kept-draft';
import type { SavedNote } from './calls';

/** What somebody typed about one memory and has not saved yet. */
export type Draft = {
  /** The memory as it was when the form opened. Null for a new one. */
  of: Pick<SavedNote, 'id' | 'title' | 'body' | 'updatedAt'> | null;
  title: string;
  body: string;
};

export const draftOf = (of: Draft['of']): Draft => ({
  of,
  title: of?.title ?? '',
  body: of?.body ?? '',
});
export const isTouched = ({ of, title, body }: Draft): boolean =>
  title !== (of?.title ?? '') || body !== (of?.body ?? '');
export const memoryDraft = createKeptDraft(isTouched);
