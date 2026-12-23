import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import type { FinderModel, FinderStatus, Report } from '../review/types';
import { api } from './api';
import { useI18n } from './i18n';
import { settingsQuery } from './settings-api';

const scope = (collections: readonly string[]) => collections.length ? `?${new URLSearchParams(collections.map((id) => ['collection', id]))}` : '';

/** What the model suggested about the chosen datasets, or everything when none is chosen. */
export function useSuggestions(collections: readonly string[]) {
  return useQuery({
    queryKey: ['graph', 'review', 'datasets', ...collections],
    queryFn: ({ signal }) => api<Report>(`/api/graph/review${scope(collections)}`, { signal }),
    placeholderData: (before) => before,
  });
}

/** Everything a "Find connections" button needs: the model it uses, a run's progress, and stopping it. */
export function useFindConnections(collections: readonly string[] = []) {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  const path = '/api/graph/suggest';
  // Settings open over the page, so choosing a model there asks again here.
  const chosen = useQuery(settingsQuery).data?.values;
  const status = useQuery({
    queryKey: ['graph', 'suggest', chosen?.['default.ask.provider'], chosen?.['default.ask.model'], chosen?.['default.connect.provider'], chosen?.['default.connect.model'], ...collections],
    queryFn: ({ signal }) => api<FinderStatus>(path + scope(collections), { signal }),
    placeholderData: (before) => before,
    refetchInterval: (query) => query.state.data?.state === 'running' ? 1_500 : false,
  });
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['graph'] }), client.invalidateQueries({ queryKey: ['mind'] }), client.invalidateQueries({ queryKey: ['relationships'] })]);
  const start = useMutation({
    mutationFn: ({ model: { provider, model, place }, own }: { model: FinderModel; own: boolean }) =>
      api<FinderStatus>(path, { method: 'POST', body: { provider, model, place, collections, own: own || undefined } }),
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: () => api<FinderStatus>(path, { method: 'DELETE' }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: refresh,
  });
  // Each finished request can bring suggestions and links, so the pages showing them follow along.
  const { data } = status;
  const step = data && `${data.state} ${data.progress?.done ?? data.last?.at ?? 0}`;
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (seen.current !== undefined && step !== undefined && seen.current !== step) void refresh();
    seen.current = step;
  });
  return { status, start, cancel };
}
