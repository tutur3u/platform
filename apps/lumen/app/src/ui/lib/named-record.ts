import { toast } from '@tuturuuu/ui/sonner';
import { LIBRARY, PROFILES } from '../../mind/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { rememberDataset } from '../new-things';
import { useInvalidate } from '../queries';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { useRecordActions } from './use-record-actions';

/** An event needs a day and a transaction an amount. Files and profiles are not made by hand. */
const NEEDS_MORE = new Set(['default-events', 'default-transactions', LIBRARY, PROFILES]);
/** Whether a name is enough for a record of this dataset. */
export const nameIsEnough = ({ id, fields }: Pick<Collection, 'id' | 'fields'>) =>
  !NEEDS_MORE.has(id) && (fields[0]?.type === 'text' || fields[0]?.type === 'longtext');

/** Makes a record that has only a name so far. The message takes it back; `undone` hears of that first. */
export function useMakeNamed() {
  const { t, collectionName, errorMessage } = useI18n();
  const invalidate = useInvalidate();
  const actions = useRecordActions(undefined);
  return async (collection: Collection, name: string, undone?: (id: string) => void): Promise<LinkedRecord | undefined> => {
    try {
      const { id } = await api<StoredRecord>(`/api/collections/${collection.id}/records`, { method: 'POST', body: { data: { [collection.fields[0]!.key]: name } } });
      rememberDataset(collection.id);
      await invalidate();
      toast.success(t('new.made', { name, dataset: collectionName(collection) }), {
        action: { label: t('app.undo'), onClick: () => { undone?.(id); void actions.remove([{ id }]); } }, duration: 8_000,
      });
      return { id, collectionId: collection.id, title: name };
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
}
