import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RecordRelationship, Relationship } from '../db/relationships';
import type { UsedType } from '../db/relationship-types';
import type { LearningItem, LearningMode, LearningSettings } from '../learning/service';
import { api } from './api';
import { incomingLabel } from './lib/link-words';

export type { LearningItem, LearningMode, LearningSettings, RecordRelationship, Relationship };

export interface TurnLearning {
  mode: LearningMode;
  model: boolean;
  modelUsed: boolean;
  items: LearningItem[];
}

export type ReviewItem = LearningItem & { threadTitle: string; question: string };

export const relationshipsQuery = (recordId: string) =>
  queryOptions({
    queryKey: ['relationships', recordId],
    queryFn: () => api<{ relationships: RecordRelationship[] }>(`/api/records/${recordId}/relationships`),
  });

/** Every kind of connection in use, with how it reads from the other end when somebody said so. */
export const relationshipTypesQuery = queryOptions({ queryKey: ['relationships', 'types'], queryFn: () => api<{ types: UsedType[] }>('/api/relationships/types').then(({ types }) => types) });
/** Reads a link from the record it points to, in the person's own words first. */
export function useIncomingLabel() {
  const types = useQuery(relationshipTypesQuery).data;
  return (label: string) => incomingLabel(label, types);
}

export const relationshipEdgesQuery = (collectionId?: string) =>
  queryOptions({
    queryKey: ['relationships', 'edges', { collectionId }],
    queryFn: () =>
      api<{ edges: { id: string; source: string; target: string; label: string }[] }>(
        `/api/relationships/edges${collectionId ? `?${new URLSearchParams({ collection: collectionId })}` : ''}`
      ),
    placeholderData: (previous) => previous,
  });

export const learningSettingsQuery = queryOptions({
  queryKey: ['learning', 'settings'],
  queryFn: () => api<LearningSettings>('/api/learning/settings'),
});

/** Reads what a turn already proposed; never scans or calls a model. */
export const turnLearningQuery = (turnId: string) =>
  queryOptions({
    queryKey: ['learning', 'turn', turnId],
    queryFn: () => api<TurnLearning>(`/api/learning/turns/${turnId}`),
  });

export const learningReviewQuery = queryOptions({
  queryKey: ['learning', 'review'],
  queryFn: () => api<{ items: ReviewItem[] }>('/api/learning/review'),
});

export const relationshipApi = {
  create: (body: { sourceId: string; targetId: string; label?: string; origin?: 'user' | 'suggestion' }) =>
    api<{ relationship: Relationship; created: boolean }>('/api/relationships', { method: 'POST', body }),
  relabel: (id: string, label: string) => api<Relationship>(`/api/relationships/${id}`, { method: 'PATCH', body: { label } }),
  remove: (id: string, revision?: number) => api<Relationship>(`/api/relationships/${id}${revision === undefined ? '' : '?revision=' + revision}`, { method: 'DELETE' }),
  restore: (id: string) => api<Relationship>(`/api/relationships/${id}/restore`, { method: 'POST' }),
};

export const learningApi = {
  saveSettings: (body: Partial<LearningSettings>) => api<LearningSettings>('/api/learning/settings', { method: 'PUT', body }),
  scan: (threadId: string, turnId: string, apply: boolean) =>
    api<TurnLearning>(`/api/learning/threads/${threadId}/turns/${turnId}/scan`, { method: 'POST', body: { apply } }),
  extract: (threadId: string, turnId: string, body: { provider: string; model: string; locale: string }) =>
    api<TurnLearning>(`/api/learning/threads/${threadId}/turns/${turnId}/extract`, { method: 'POST', body }),
  act: (id: string, action: 'accept' | 'skip' | 'undo', body: Record<string, string> = {}) =>
    api<LearningItem>(`/api/learning/items/${id}/${action}`, { method: 'POST', body }),
};

/** Links, relationships, the graph and learning all read again after a link changes. */
export function useInvalidateLinks() {
  const client = useQueryClient();
  return () =>
    Promise.all(
      ['relationships', 'links', 'graph', 'related', 'learning', 'records', 'titles', 'collections', 'record-history'].map((key) =>
        client.invalidateQueries({ queryKey: [key] })
      )
    );
}
