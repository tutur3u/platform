import { type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalJob } from '../local-ai/jobs';
import type { Machine, MachineNow } from '../local-ai/machine';
import { api } from './api';
import type { LocalProviderStatus } from './types';

export const localProvidersQuery = queryOptions({
  queryKey: ['local-providers'],
  queryFn: () => api<LocalProviderStatus[]>('/api/local-providers'),
  refetchOnMount: 'always',
});

/** The computer Lumen runs on, which is also where its local models run. */
export const machineQuery = queryOptions({
  queryKey: ['machine'],
  queryFn: () => api<Machine>('/api/local-ai/machine'),
  staleTime: 10_000,
  // Free memory changes as apps open and close.
  refetchInterval: 15_000,
});

/** Read again every few seconds while its page is open. The query library stops while the window is hidden. */
export const machineNowQuery = queryOptions({
  queryKey: ['machine-now'],
  queryFn: () => api<MachineNow>('/api/local-ai/machine/now'),
  staleTime: 0,
  gcTime: 0,
  refetchInterval: 3_000,
  refetchIntervalInBackground: false,
});

type Speeds = { provider: string; model: string; speed: number }[];

/** Tokens a second for each local model Lumen has timed in the last 30 days, by `provider/model`. */
export const modelSpeedQuery = queryOptions({
  queryKey: ['model-speeds'],
  queryFn: () => api<Speeds>('/api/local-ai/speeds'),
  select: (speeds) => new Map(speeds.map((item) => [`${item.provider}/${item.model}`, item.speed])),
  staleTime: 60_000,
});

export function useSpeedCheck() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { provider: string; model: string }) => api<Speeds>('/api/local-ai/speeds', { method: 'POST', body }),
    onSuccess: (speeds) => client.setQueryData(modelSpeedQuery.queryKey, speeds),
  });
}

export interface SetupStatus {
  installed?: boolean;
  macLocation?: 'system' | 'legacy' | 'missing' | 'conflict';
  installerBytes?: number;
  installerVersion?: string;
  downloaded?: boolean;
  job: LocalJob;
}

type JobKey = 'builtin' | 'ollama' | 'lmstudio';

/** Every download and load since Lumen opened, for the signs outside the Models page. */
export const localJobsQuery = queryOptions({
  queryKey: ['local-jobs'],
  queryFn: () => api<Partial<Record<JobKey, LocalJob>>>('/api/local-ai/jobs'),
  staleTime: 0,
  refetchInterval: (query) => Object.values(query.state.data ?? {}).some((job) => job.state === 'working') ? 1_000 : false,
});

/** Reads again what a finished download or load may have changed. */
export async function refreshAfterJob(client: QueryClient, id: JobKey, done: boolean) {
  const keys = done ? [['settings'], ['local-providers'], ['embeddings'], ['related'], ['meta'], ['local-provider', id], ['model-speeds'], ['loaded-models']] : [['local-providers'], ['local-provider', id], ['loaded-models']];
  await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
}

export function useLocalSetup(id: JobKey) {
  const client = useQueryClient();
  const queryKey = ['local-setup', id];
  const endpoint = id === 'builtin' ? '/api/local-ai/builtin' : `/api/local-ai/runtime/${id}`;
  const status = useQuery({
    queryKey,
    queryFn: async () => {
      const before = client.getQueryData<SetupStatus>(queryKey);
      const result = await api<SetupStatus>(endpoint);
      if (before?.job.state === 'working' && result.job.state !== 'working') {
        // Waited for, so a row goes from its progress straight to "In use".
        await refreshAfterJob(client, id, result.job.state === 'done').catch(() => undefined);
      }
      if (result.job.state === 'working' && client.getQueryData(localJobsQuery.queryKey)?.[id]?.state !== 'working') void client.invalidateQueries({ queryKey: localJobsQuery.queryKey });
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
      void client.invalidateQueries({ queryKey: localJobsQuery.queryKey });
    },
  });
  const cancel = useMutation({
    mutationFn: () => api<LocalJob>(`/api/local-ai/jobs/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void status.refetch(); void client.invalidateQueries({ queryKey: localJobsQuery.queryKey }); },
  });
  return { status, start, cancel };
}
