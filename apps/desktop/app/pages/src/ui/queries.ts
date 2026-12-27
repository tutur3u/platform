import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Keep } from '../chat-changes/added-since';
import { api } from './api';
import { changesOf, saveChanges } from './lib/save-changes';
import type { Collection, Graph, LinkedRecord, Meta, RecordData, RecordLinks, StoredRecord } from './types';

export const RECORD_PAGE = 500;

export const metaQuery = queryOptions({
  queryKey: ['meta'],
  queryFn: () => api<Meta>('/api/meta'),
  // A provider whose readiness is still being checked is asked about again.
  refetchInterval: (query) => (query.state.data?.providers.some((provider) => provider.checking) ? 2_000 : false),
});

export const collectionsQuery = queryOptions({
  queryKey: ['collections'],
  queryFn: () => api<Collection[]>('/api/collections'),
});

export const recordsQuery = (collectionId: string, search: string, limit: number) =>
  queryOptions({
    queryKey: ['records', collectionId, { search, limit }],
    queryFn: () =>
      api<{ records: StoredRecord[]; total: number }>(
        `/api/collections/${collectionId}/records?${new URLSearchParams({ search, limit: String(limit) })}`
      ),
    placeholderData: (previous) => previous,
  });

/** Records by title, across collections or in one, for link pickers and chips. */
export const titlesQuery = (q: string, collectionId?: string, limit = 20) =>
  queryOptions({
    queryKey: ['titles', { q, collectionId, limit }],
    queryFn: () =>
      api<LinkedRecord[]>(
        `/api/titles?${new URLSearchParams({ q, limit: String(limit), ...(collectionId ? { collection: collectionId } : {}) })}`
      ),
    placeholderData: (previous) => previous,
  });

export const linksQuery = (recordId: string) =>
  queryOptions({
    queryKey: ['links', recordId],
    queryFn: () => api<RecordLinks>(`/api/records/${recordId}/links`),
  });

/** `first`: ids joined by commas that are drawn even when there are too many records to draw all. */
export const graphQuery = (collectionId?: string, first?: string) =>
  queryOptions({
    queryKey: ['graph', { collectionId, first }],
    queryFn: () => api<Graph>(`/api/graph?${new URLSearchParams({ ...(collectionId && { collection: collectionId }), ...(first && { first }) })}`),
    placeholderData: (previous) => previous,
  });

/** Everything that shows records or counts reads again after a change. */
export function useInvalidate() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['records'] }),
      client.invalidateQueries({ queryKey: ['record'] }),
      client.invalidateQueries({ queryKey: ['relationships'] }),
      client.invalidateQueries({ queryKey: ['collections'] }),
      client.invalidateQueries({ queryKey: ['titles'] }),
      client.invalidateQueries({ queryKey: ['links'] }),
      client.invalidateQueries({ queryKey: ['graph'] }),
      client.invalidateQueries({ queryKey: ['related'] }),
      client.invalidateQueries({ queryKey: ['record-history'] }),
      client.invalidateQueries({ queryKey: ['facts'] }),
      client.invalidateQueries({ queryKey: ['relationship-history'] }),
      client.invalidateQueries({ queryKey: ['guide-setup'] }),
      client.invalidateQueries({ queryKey: ['mind', 'explorer'] }),
      client.invalidateQueries({ queryKey: ['mind', 'improve', 'summary'] }),
    ]);
}

export function useCreateRecords(collectionId: string, source?: 'generate') {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (value: RecordData[] | { items: RecordData[]; model?: string }) =>
      api<StoredRecord[]>(`/api/collections/${collectionId}/records/bulk`, {
        method: 'POST', body: { ...(Array.isArray(value) ? { items: value } : value), source },
      }),
    onSettled: invalidate,
  });
}

type Deletion = { id: string; version: number };

export function useUndoDelete() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (items: Deletion[]) => api<StoredRecord[]>('/api/records/undo-delete', { method: 'POST', body: { items } }),
    onSettled: invalidate,
  });
}

export function useDuplicateRecords() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (ids: string[]) => api<StoredRecord[]>('/api/records/duplicate', { method: 'POST', body: { ids } }),
    onSettled: invalidate,
  });
}

export function useDeleteRecords() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (ids: string[]) => api<{ deleted: number; undo: Deletion[] }>('/api/records/delete', { method: 'POST', body: { ids, withUndo: true } }),
    onSettled: invalidate,
  });
}

/** Undo of an entry that was just saved. It is only deleted while it is as it was saved; `keep` leaves it and empties these fields. */
export const undoNew = (id: string, keep?: Keep) => api<{ kept: boolean }>(`/api/records/${id}/undo-new`, { method: 'POST', body: { keep } });
export function useUndoNew() {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: ({ id, keep }: { id: string; keep?: Keep }) => undoNew(id, keep), onSettled: invalidate });
}

export function useUpdateRecord() {
  const invalidate = useInvalidate();
  return useMutation({
    /** `before` is the record as it was read. Only what differs is sent, so a newer edit elsewhere stays. */
    mutationFn: ({ id, before, data }: { id: string; before: RecordData; data: RecordData }) => saveChanges(id, changesOf(before, data)),
    onSettled: invalidate,
  });
}

export interface RelatedRecords {
  related: { record: LinkedRecord; score: number; via: 'link' | 'embedding' | 'text' }[];
  embeddings: 'off' | 'ready' | 'stale' | 'unavailable';
}

/** Records like this one: its links first, then by meaning (embeddings) or shared words. */
export const relatedQuery = (recordId: string) =>
  queryOptions({
    queryKey: ['related', recordId],
    queryFn: () => api<RelatedRecords>(`/api/records/${recordId}/related?limit=8`),
    staleTime: 30_000,
  });
