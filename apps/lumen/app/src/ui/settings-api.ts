import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EmbeddingProvider } from '../embeddings/config';
import type { IndexStatus } from '../embeddings/types';
import { api } from './api';

export interface SettingValues {
  'retrieval.method'?: import('../retrieval/types').Method;
  'default.generate.provider'?: string | null;
  'default.generate.model'?: string | null;
  'default.ask.provider'?: string | null;
  'default.ask.model'?: string | null;
  'default.suggest.provider'?: string | null;
  'default.suggest.model'?: string | null;
  'default.connect.provider'?: string | null;
  'default.connect.model'?: string | null;
  'chat.page'?: boolean;
  'web.enabled'?: boolean;
  'web.dailyCredits'?: number;
  'chat.opening'?: boolean;
  'ui.density'?: 'comfortable' | 'compact';
  'updates.channel'?: 'main';
  'updates.autoCheck'?: boolean;
  'logs.retentionDays'?: number;
  'logs.verbose'?: boolean;
  'privacy.telemetry'?: boolean;
  'embeddings.provider'?: EmbeddingProvider;
  'embeddings.model'?: string;
}

export interface SettingsInfo {
  values: SettingValues;
  dataDir: string;
  logsPath: string;
  backupsDir: string;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export const LOG_LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
export const LOG_SOURCES = ['ai', 'generation', 'import', 'migration', 'upgrade', 'server', 'sync', 'app'] as const;

export interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  source: string;
  event: string;
  message: string;
  data: unknown;
}

export interface UpdateStatus {
  skipped?: boolean;
  current: string;
  checkedAt: number | null;
  available: number | null;
  error?: string;
}

export const settingsQuery = queryOptions({
  queryKey: ['settings'],
  queryFn: () => api<SettingsInfo>('/api/settings'),
});

export function useSaveSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: SettingValues) => api<SettingsInfo>('/api/settings', { method: 'PUT', body: { values } }),
    onSuccess: (data) => client.setQueryData(settingsQuery.queryKey, data),
  });
}

/** Table rows are shorter in compact density. */
export function useDensity() {
  const settings = useQuery(settingsQuery);
  return settings.data?.values['ui.density'] ?? 'comfortable';
}

export const backupsQuery = queryOptions({
  queryKey: ['backups'],
  queryFn: () => api<{ backups: { name: string; size: number; createdAt: string }[] }>('/api/backups'),
});

export const updateQuery = queryOptions({
  queryKey: ['update'],
  queryFn: ({ signal }) => api<UpdateStatus>('/api/update/status?auto=1', { signal }),
  staleTime: (query) => query.state.data?.skipped ? 0 : 10 * 60_000,
});

export const logsQuery = (filters: { level: LogLevel | ''; source: string; q: string }, live: boolean) =>
  queryOptions({
    queryKey: ['logs', filters],
    queryFn: () =>
      api<{ entries: LogEntry[]; lastId: number }>(
        `/api/logs?${new URLSearchParams({
          ...(filters.level ? { level: filters.level } : {}),
          q: filters.q,
          limit: '500',
          ...(filters.source ? { source: filters.source } : {}),
        })}`
      ),
    refetchInterval: live ? 2_000 : false,
    placeholderData: (previous) => previous,
  });

export const embeddingsQuery = queryOptions({
  queryKey: ['embeddings'],
  queryFn: () => api<IndexStatus>('/api/embeddings/status'),
  // Lumen indexes by itself, so the numbers change without a click.
  refetchInterval: ({ state: { data } }) => {
    const states = data ? [data.state, data.next?.state] : [];
    if (states.includes('indexing') || states.includes('waiting')) return 2_000;
    return !data || (data.state === 'off' && !data.next) ? false : 10_000;
  },
});
