import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../i18n';
import { useDuplicateRecords, useDeleteRecords, useUndoDelete } from '../queries';
import type { Collection, StoredRecord } from '../types';
import { copyText } from './clipboard';
import { type CopyFormat, formatRecords } from './records';

/** Records one request may change. */
const BULK = 1_000;
async function inParts<Item, Result>(items: Item[], work: (part: Item[]) => Promise<Result[]>) {
  const done: Result[] = [];
  for (let start = 0; start < items.length; start += BULK) done.push(...await work(items.slice(start, start + BULK)));
  return done;
}

/** Delete with Undo, duplicate and copy: the actions the tables and the record panel offer. Only copying needs the collection. */
export function useRecordActions(collection: Collection | undefined, onCreated?: (records: StoredRecord[]) => void) {
  const { t, errorMessage, fieldLabel } = useI18n();
  const duplicate = useDuplicateRecords();
  const undoDelete = useUndoDelete();
  const remove = useDeleteRecords();

  const restore = async (items: { id: string; version: number }[]) => {
    try {
      const created = await inParts(items, (part) => undoDelete.mutateAsync(part));
      onCreated?.(created);
      toast.success(t('records.restored', { n: created.length }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return {
    creating: duplicate.isPending || undoDelete.isPending,
    async remove(records: { id: string }[]) {
      if (!records.length) return;
      const undo: { id: string; version: number }[] = [];
      const back = () => undo.length ? { label: t('app.undo'), onClick: () => void restore(undo) } : undefined;
      let deleted = 0;
      try {
        await inParts(records, async (part) => {
          const done = await remove.mutateAsync(part.map((record) => record.id));
          deleted += done.deleted;
          undo.push(...done.undo);
          return [];
        });
        toast.success(t('records.deleted', { n: deleted }), { action: back(), duration: 8_000 });
      } catch (error) {
        // An earlier part may be gone already, so it can still be brought back.
        toast.error(errorMessage(error), { action: back(), duration: 8_000 });
      }
    },
    async duplicate(records: { id: string }[]) {
      try {
        const created = await inParts(records, (part) => duplicate.mutateAsync(part.map((record) => record.id)));
        onCreated?.(created);
        toast.success(t('records.duplicated', { n: created.length }));
        return created;
      } catch (error) {
        toast.error(errorMessage(error));
        return [];
      }
    },
    async copy(records: StoredRecord[], format: CopyFormat) {
      if (!collection) return;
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
