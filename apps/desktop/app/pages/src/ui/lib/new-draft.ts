import type { Collection } from '../types';
import type { RecordDrafts } from './record-drafts';

/** Where the unsaved text of a new record of this dataset is kept. */
export const newDraft = (collectionId: string) => `new:${collectionId}`;

type Dataset = Pick<Collection, 'id' | 'fields'>;
const isText = (type?: string) => type === 'text' || type === 'longtext';

/**
 * Another dataset was chosen for a new record. The name goes along, and so does every field that is the same there.
 * The rest waits where it was typed, and nothing that already waits in the other dataset is replaced.
 */
export function moveDraft(drafts: RecordDrafts, from: Dataset, to: Dataset) {
  const { values } = drafts.get(newDraft(from.id));
  for (const [key, value] of Object.entries(values)) {
    const at = from.fields.findIndex((field) => field.key === key);
    const field = from.fields[at];
    const same = !field ? undefined : at === 0 ? to.fields[0]
      : to.fields.slice(1).find((item) => item.key === key && item.type === field.type && item.target === field.target);
    if (!same || (at === 0 && !(isText(field!.type) && isText(same.type)))) continue;
    if (same.type === 'choice' && !same.options?.includes(String(value))) continue;
    if (same.key in drafts.get(newDraft(to.id)).values) continue;
    drafts.type(newDraft(to.id), same.key, value, null);
    drafts.drop(newDraft(from.id), [key]);
  }
}
