import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { exportCollection, exportFileName, type ExportFormat } from '../../domain/export';
import type { Collection, StoredRecord } from '../types';
import { useI18n } from '../i18n';
import { saveFile } from './download';

type Name = 'all-files' | 'before-deleting';
type End = { name: string; end: Awaited<ReturnType<typeof saveFile>> };

/** A single text file, with a brief notice when the save finishes. */
export function useTextExport() {
  const { t, errorMessage } = useI18n();
  return async ({ fileName, content }: { fileName: string; content: string }) => {
    const saved = t('records.exported', { name: fileName });
    try {
      const end = await saveFile(fileName, new Blob([content]));
      if (end === 'saved') toast.success(saved);
      else if (end === 'browser') toast.info(t('export.browser'));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
}

/** Each collection has its own fields and save dialog. Report the selection once, after the last dialog. */
export function useRecordExport() {
  const { t, errorMessage } = useI18n();
  return async (parts: { collection: Collection; records: StoredRecord[] }[], format: ExportFormat) => {
    let files = 0;
    let n = 0;
    let browser = false;
    let failure: string | undefined;
    for (const { collection, records } of parts) {
      try {
        const content = exportCollection(collection, records, format);
        const end = await saveFile(exportFileName(collection, format), new Blob([content]));
        if (end === 'browser') browser = true;
        if (end !== 'saved') continue;
        files += 1;
        n += records.length;
      } catch (error) {
        failure ??= errorMessage(error);
      }
    }
    if (browser) toast.info(t('export.browser'));
    if (files) toast.success(files > 1 ? t('ex.exportedFiles', { n, files }) : t('records.exportedSelection', { n }));
    if (failure) toast.error(failure);
  };
}

/**
 * One export at a time, from reading it to the file in its place. `words` say where it stands and stay there, because
 * somebody may delete the originals next. `read` gives nothing when the person changed their mind before it was saved.
 * All of it is kept outside the component, so it still holds after a window was closed and opened again. `busy` counts
 * every export of this kind, whichever button began it.
 */
export function useExport(of: Name) {
  const { t, errorMessage } = useI18n();
  const cache = useQueryClient().getMutationCache();
  const { mutate } = useMutation({
    mutationKey: ['export', of],
    // How it ended stays until somebody has read it, however long that takes.
    gcTime: Infinity,
    mutationFn: async ({ name, read }: { name: string; read: () => Promise<Blob | undefined> }): Promise<End> => {
      const file = await read();
      return { name, end: file ? await saveFile(name, file) : 'cancelled' };
    },
  });
  const busy = useMutationState({ filters: { mutationKey: ['export'], status: 'pending' }, select: () => true }).length > 0;
  const last = useMutationState({ filters: { mutationKey: ['export', of] }, select: ({ state }) => ({ error: state.error, data: state.data as End | undefined }) }).at(-1);
  const words = busy ? t('export.running')
    : last?.error ? `${t('export.failed')} ${errorMessage(last.error)}`
    : last?.data?.end === 'saved' ? t('records.exported', { name: last.data.name })
    : last?.data?.end === 'cancelled' ? t('export.cancelled')
    : last?.data ? t('export.browser') : undefined;
  return {
    run: (name: string, read: () => Promise<Blob | undefined>) => mutate({ name, read }), busy, words,
    /** Forgets what was said about exports that have ended. One that still runs says its end. */
    forget: () => { for (const one of cache.findAll({ mutationKey: ['export', of] })) if (one.state.status !== 'pending') cache.remove(one); },
  };
}
