import { queryOptions } from '@tanstack/react-query';
import type { DatasetSnapshot, Lens, RecordVersion } from '../data/history-types';
import type { RelationshipFrame } from '../data/relationship-history';
import type { InputStatus, RawDetail, RawInput } from '../data/raw-types';
import { api } from './api';

export const WIKI_URL = 'https://tuturuuu.com/wiki/lumen';

export const rawListQuery = (collection: string | undefined, q: string, status: InputStatus | '') => queryOptions({
  queryKey: ['raw-list', collection, q, status],
  queryFn: () => api<{ items: RawInput[]; counts: Partial<Record<InputStatus, number>> }>(
    `/api/data/raw?${new URLSearchParams({ q, ...(collection ? { collection } : {}), ...(status ? { status } : {}) })}`
  ),
  placeholderData: (previous) => previous,
});

export const rawQuery = (id: string) => queryOptions({
  queryKey: ['raw', id], queryFn: () => api<RawDetail>(`/api/data/raw/${id}`),
});

export const historyQuery = (id: string) => queryOptions({
  queryKey: ['record-history', id],
  queryFn: () => api<{ versions: RecordVersion[]; next: number | null }>(`/api/records/${id}/history`),
});

export const lensesQuery = queryOptions({
  queryKey: ['lenses'], queryFn: () => api<Lens[]>('/api/data/lenses'),
});

export const collectionLensQuery = (id: string) => queryOptions({
  queryKey: ['collection-lens', id], queryFn: () => api<Lens>(`/api/collections/${id}/lens`),
});

export const relationshipQuery = (at: number, since?: number, filter?: { record?: string; collection?: string }) => queryOptions({
  queryKey: ['relationship-history', at, since, filter],
  queryFn: () => api<RelationshipFrame>(`/api/data/relationships?${new URLSearchParams({
    at: String(at), ...(since ? { since: String(since) } : {}),
    ...(filter?.record ? { record: filter.record } : {}), ...(filter?.collection ? { collection: filter.collection } : {}),
  })}`),
  placeholderData: (previous) => previous,
});

export const getSnapshot = (id: string, at: number) => api<DatasetSnapshot>(`/api/collections/${id}/snapshot?at=${at}`);
