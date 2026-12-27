import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Entry, Library } from '../../../studio/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';

export const studioQuery = queryOptions({
  queryKey: ['studio', 'library'],
  queryFn: ({ signal }) => api<Library>('/api/studio', { signal }),
  staleTime: 0,
  gcTime: 0,
  refetchOnWindowFocus: true,
});

export function useStudioWrite(onSaved?: () => void) {
  const client = useQueryClient();
  const { t, errorMessage } = useI18n();
  return useMutation({
    gcTime: 0,
    // `done` says something else than "Saved" afterwards.
    mutationFn: ({ path, method, body }: { path: string; method: 'POST' | 'PUT' | 'DELETE'; body?: unknown; done?: () => void }) =>
      api<Library>('/api/studio/' + path, { method, body }),
    onMutate: () => client.cancelQueries({ queryKey: ['studio'] }),
    onSuccess: (library, { done }) => {
      client.setQueryData(studioQuery.queryKey, library);
      void client.invalidateQueries({ queryKey: ['studio', 'chat'] });
      if (done) done();
      else toast.success(t('studio.saved'));
      onSaved?.();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      void client.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}

/** Deletes an entry at once and offers to put it back. */
export function useStudioRemove() {
  const { t } = useI18n();
  const write = useStudioWrite();
  const remove = ({ id, title }: Entry, revision: string, done: () => void) => write.mutate({
    path: `entries/${id}?revision=${revision}`, method: 'DELETE',
    done: () => {
      done();
      toast.success(t('studio.deleted', { name: title }), {
        duration: 10_000,
        action: {
          label: t('app.undo'),
          onClick: () => write.mutate({ path: `entries/${id}/restore`, method: 'POST', body: {}, done: () => toast.success(t('studio.restored')) }),
        },
      });
    },
  });
  return { remove, pending: write.isPending };
}
