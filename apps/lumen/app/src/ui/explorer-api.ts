import { queryOptions } from '@tanstack/react-query';
import type { FindResult } from '../find/find';
import type { ExplorerSummary, RecordSource, RecordSummary } from '../mind/explorer';
import { api } from './api';

/** Every record of every collection. Read again with the records themselves. */
export const allRecordsQuery = queryOptions({
  queryKey: ['records', 'all'],
  queryFn: () => api<{ records: RecordSummary[] }>('/api/explorer/records'),
});

/** Records with these words anywhere in them. `exact` names those with the accents as typed. */
export const matchesQuery = (q: string) => queryOptions({
  queryKey: ['records', 'matches', q],
  queryFn: () => api<{ ids: string[]; exact: string[] }>(`/api/explorer/matches?${new URLSearchParams({ q })}`),
  enabled: Boolean(q.trim()),
  placeholderData: (previous) => previous,
});

export const explorerSummaryQuery = queryOptions({
  queryKey: ['mind', 'explorer'],
  queryFn: () => api<ExplorerSummary>('/api/explorer/summary'),
  refetchInterval: 15_000,
});

export const recordSourceQuery = (id: string) => queryOptions({
  queryKey: ['record', id, 'source'],
  queryFn: () => api<{ source: RecordSource | null }>(`/api/explorer/records/${id}/source`),
});

/** Records and chats for Search, best match first. Kept only while Search is open. */
export const findQuery = (q: string) => queryOptions({
  queryKey: ['records', 'find', q],
  queryFn: ({ signal }) => api<FindResult>(`/api/find?${new URLSearchParams({ q })}`, { signal }),
  enabled: Boolean(q),
  placeholderData: (previous) => previous,
  gcTime: 0,
  retry: false,
});
