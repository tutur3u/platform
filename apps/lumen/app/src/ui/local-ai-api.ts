import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalJob } from '../local-ai/jobs';
import { api } from './api';

interface SetupStatus {
  installed?: boolean;
  macLocation?: 'system' | 'legacy' | 'missing' | 'conflict';
  installerBytes?: number;
  installerVersion?: string;
  downloaded?: boolean;
  job: LocalJob;
}

export function useLocalSetup(id: 'builtin' | 'ollama' | 'lmstudio') {
  const client = useQueryClient();
  const queryKey = ['local-setup', id];
  const endpoint = id === 'builtin' ? '/api/local-ai/builtin' : `/api/local-ai/runtime/${id}`;
  const status = useQuery({
    queryKey,
    queryFn: async () => {
      const before = client.getQueryData<SetupStatus>(queryKey);
      const result = await api<SetupStatus>(endpoint);
      if (before?.job.state === 'working' && result.job.state !== 'working') {
        const keys = result.job.state === 'done'
          ? [['settings'], ['embeddings'], ['related'], ['local-providers'], ['meta'], ['local-provider', id]]
          : [['local-providers'], ['local-provider', id]];
        for (const key of keys) {
          void client.invalidateQueries({ queryKey: key });
        }
      }
      return result;
    },
    refetchInterval: (query) => query.state.data?.job.state === 'working' ? 800 : false,
    refetchOnMount: 'always',
  });
  const start = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<LocalJob>(endpoint, { method: 'POST', body }),
    onSuccess: (job) => {
      client.setQueryData<SetupStatus>(queryKey, (before) => ({ ...before, job }));
      void status.refetch();
    },
  });
  const cancel = useMutation({
    mutationFn: () => api<LocalJob>(`/api/local-ai/jobs/${id}`, { method: 'DELETE' }),
    onSuccess: () => void status.refetch(),
  });
  return { status, start, cancel };
}
