import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../i18n';
import { useDeleteRecords, useUndoDelete } from '../queries';

/** Deletes one record at once and offers to bring it back. False when it is still there. */
export function useDeleteOne() {
  const { t, errorMessage } = useI18n();
  const remove = useDeleteRecords();
  const restore = useUndoDelete();
  return {
    deleting: remove.isPending,
    async deleteOne(id: string, message: string) {
      try {
        const { undo } = await remove.mutateAsync([id]);
        toast(message, { action: { label: t('mind.undo'), onClick: () => restore.mutate(undo, { onError: (error) => toast.error(errorMessage(error)) }) } });
        return true;
      } catch (error) {
        toast.error(errorMessage(error));
        return false;
      }
    },
  };
}
