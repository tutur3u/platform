import { queryOptions } from '@tanstack/react-query';
import { api } from './api';

export interface SetupState { firstRun: boolean; scenario: string | null; collection: string | null; data: boolean; chat: boolean; model: boolean }

export const setupQuery = queryOptions({
  queryKey: ['guide-setup'],
  queryFn: () => api<SetupState>('/api/guide/setup'),
});

export const scenarioPromptQuery = (id?: string) => queryOptions({
  queryKey: ['scenario-prompt', id],
  queryFn: () => api<{ generate: Record<'en' | 'vi', string>; ask: Record<'en' | 'vi', string> } | null>(`/api/guide/scenario/${id}`),
  enabled: Boolean(id),
});
