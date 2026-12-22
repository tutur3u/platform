import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../i18n';
import { useDuplicateRecords, useDeleteRecords, useUndoDelete } from '../queries';
import type { Collection, StoredRecord } from '../types';
import { copyText } from './clipboard';
import { type CopyFormat, formatRecords } from './records';

/** Delete with Undo, duplicate and copy: the actions both the table and the record panel offer. */
export function useRecordActions(collection: Collection, onCreated?: (records: StoredRecord[]) => void) {
  const { t, errorMessage, fieldLabel } = useI18n();
  const duplicate = useDuplicateRecords();
  const undoDelete = useUndoDelete();
  const remove = useDeleteRecords();

  const restore = async (items: { id: string; version: number }[]) => {
    try {
      const created = await undoDelete.mutateAsync(items);
      onCreated?.(created);
      toast.success(t('records.restored', { n: created.length }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return {
    creating: duplicate.isPending || undoDelete.isPending,
    async remove(records: StoredRecord[]) {
      if (!records.length) return;
      try {
        const { deleted, undo } = await remove.mutateAsync(records.map((record) => record.id));
        toast.success(t('records.deleted', { n: deleted }), {
          action: undo.length ? { label: t('app.undo'), onClick: () => void restore(undo) } : undefined,
          duration: 8_000,
        });
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
    async duplicate(records: StoredRecord[]) {
      try {
        const created = await duplicate.mutateAsync(records.map((record) => record.id));
        onCreated?.(created);
        toast.success(t('records.duplicated', { n: created.length }));
        return created;
      } catch (error) {
        toast.error(errorMessage(error));
        return [];
      }
    },
    async copy(records: StoredRecord[], format: CopyFormat) {
      const text = formatRecords(
        collection,
        records.map((record) => record.data),
        format,
        (field) => fieldLabel(collection, field)
      );
      if (await copyText(text)) toast.success(t('records.copied', { n: records.length }));
      else toast.error(t('error.clipboard'));
    },
  };
}
