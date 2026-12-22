import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Library } from '../../../studio/types';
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
    mutationFn: ({ path, method, body }: { path: string; method: 'POST' | 'PUT' | 'DELETE'; body?: unknown }) =>
      api<Library>('/api/studio/' + path, { method, body }),
    onMutate: () => client.cancelQueries({ queryKey: ['studio'] }),
    onSuccess: (library) => {
      client.setQueryData(studioQuery.queryKey, library);
      void client.invalidateQueries({ queryKey: ['studio', 'chat'] });
      toast.success(t('studio.saved'));
      onSaved?.();
    },
    onError: (error) => {
      toast.error(errorMessage(error));
      void client.invalidateQueries({ queryKey: ['studio'] });
    },
  });
}
