import { LIBRARY } from '../../mind/types';
import type { Collection, StoredRecord } from '../types';

/** The name of the file a record was made from. Undefined for everything else, such as a saved page or a note. */
export function fileNameOf(collection: Pick<Collection, 'id'>, { data }: Pick<StoredRecord, 'data'>) {
  if (collection.id !== LIBRARY || typeof data.path !== 'string') return undefined;
  return data.path.split(/[\\/]/).at(-1)?.trim() || undefined;
}
