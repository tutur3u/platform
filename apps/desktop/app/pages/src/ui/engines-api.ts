import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Engine } from '../local-ai/engines';
import type { LocalJob } from '../local-ai/jobs';
import type { EngineUpdate } from '../local-ai/lms-command';
import { api } from './api';
import { localJobsQuery } from './local-ai-api';

export type { Engine };

export const enginesQuery = queryOptions({
  queryKey: ['engines'],
  queryFn: () => api<Engine[]>('/api/local-ai/engines'),
  staleTime: 0,
  refetchOnWindowFocus: true,
});

export const useOpenEngine = () => useMutation({ mutationFn: (id: string) => api(`/api/local-ai/engines/${id}/open`, { method: 'POST', body: {} }) });

/** Asked only when the person presses the button: LM Studio looks on the internet for it. */
export const useEngineCheck = () => useMutation({ mutationFn: async () => (await api<{ updates: EngineUpdate[] }>('/api/local-ai/engines/lmstudio/check', { method: 'POST', body: {} })).updates });

export function useEngineUpdate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api<LocalJob>('/api/local-ai/engines/lmstudio/update', { method: 'POST', body: { consent: true } }),
    onSettled: () => Promise.all([['local-setup', 'lmstudio'], localJobsQuery.queryKey].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}
