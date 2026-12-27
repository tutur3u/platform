import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Guard, GuardLevel } from '../local-ai/memory-guard';
import type { LoadedModel } from '../server/memory-routes';
import { api } from './api';
import { localProvidersQuery, machineNowQuery } from './local-ai-api';

export type { Guard, GuardLevel, LoadedModel };

/** The most memory a local model may take. It moves with what is free, so it is read again while shown. */
export const guardQuery = queryOptions({
  queryKey: ['memory-guard'],
  queryFn: () => api<Guard>('/api/local-ai/guard'),
  refetchInterval: 10_000,
  refetchIntervalInBackground: false,
});

/** The local models in memory now, of every server on this computer. */
export const loadedQuery = queryOptions({
  queryKey: ['loaded-models'],
  queryFn: () => api<LoadedModel[]>('/api/local-ai/loaded'),
  staleTime: 0,
  refetchInterval: 6_000,
  refetchIntervalInBackground: false,
});

export function useSaveGuard() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { level: GuardLevel; customBytes?: number }) => api<Guard>('/api/local-ai/guard', { method: 'PUT', body }),
    onSuccess: (guard) => client.setQueryData(guardQuery.queryKey, guard),
  });
}

/** Takes a model out of memory. It stays installed. */
export function useUnload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Pick<LoadedModel, 'provider' | 'model'>) => api<LoadedModel[]>('/api/local-ai/unload', { method: 'POST', body }),
    onSuccess: (loaded) => {
      client.setQueryData(loadedQuery.queryKey, loaded);
      for (const { queryKey } of [localProvidersQuery, machineNowQuery, guardQuery]) void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ['guard-check'] });
    },
  });
}

/** What the check before a load found. The sizes are missing when Lumen knows nothing about the model. */
export interface GuardCheck {
  allowed: boolean;
  /** It would load, but other apps have to make room for it. */
  tight: boolean;
  needBytes: number | null;
  availableBytes: number | null;
  context: number | null;
  loaded: LoadedModel[];
  shorterContext: number | null;
  smaller: { provider: 'ollama' | 'lmstudio'; model: string; name: string; installed: boolean } | null;
}

/** Why a model was held back, and what would let it load. */
export const useGuardCheck = (provider: string, model: string, enabled: boolean) => useQuery({
  queryKey: ['guard-check', provider, model],
  queryFn: () => api<GuardCheck>('/api/local-ai/guard/check', { method: 'POST', body: { provider, model } }),
  enabled,
  staleTime: 0,
});
