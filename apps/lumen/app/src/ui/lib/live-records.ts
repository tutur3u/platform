import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Lookup } from '../../voice/types';
import { api } from '../api';

/**
 * `agreed`: the person has seen the notice and says their key is on a paid plan. `nearby`: they confirmed that a natural
 * talk can hear people near them. `natural`: this Lumen offers one at all.
 */
export interface RecordsState { on: boolean; agreed: boolean; nearby: boolean; natural: boolean }

/** Whether Gemini may look things up, as the server has it. */
export const recordsQuery = queryOptions({ queryKey: ['voice-records'], queryFn: () => api<RecordsState>('/api/voice/records') });

export function useSaveRecords() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { on: boolean; paid?: true }) => api<RecordsState>('/api/voice/records', { method: 'POST', body }),
    onSuccess: (state) => client.setQueryData(recordsQuery.queryKey, state),
  });
}

export function useAgreeNearby() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api<RecordsState>('/api/voice/natural', { method: 'POST', body: { nearby: true } }),
    onSuccess: (state) => client.setQueryData(recordsQuery.queryKey, state),
  });
}

/** A lookup comes twice, when it starts and when it ends. */
export function withLookup(lookups: readonly Lookup[], next: Lookup): Lookup[] {
  const at = lookups.findIndex(({ id }) => id === next.id);
  return at < 0 ? [...lookups, next] : lookups.map((lookup, index) => index === at ? next : lookup);
}
