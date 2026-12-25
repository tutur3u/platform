import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useI18n } from '../i18n';
import { saveFile } from './download';

type Name = 'all-files' | 'before-deleting';
type End = { name: string; end: Awaited<ReturnType<typeof saveFile>> };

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
