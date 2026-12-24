import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { Reading, UnreadSource } from '../mind/import-many';
import type { ImportOutcome } from '../mind/import-outcome';
import type { FileQuery, ImportFiles, ImportReport, SourceRecords } from '../mind/import-report';
import type { ImportResult } from '../mind/import-result';
import type { ImportRuns } from '../mind/import-runs';
import type { SourceSteps } from '../mind/step-tasks';
import { api } from './api';

/** As often as the list of running work, so both show the same number. */
const LIVE = 1_000;
const CALM = 5_000;

/** Everything about one folder or zip. Asked for often while something in it still changes. */
export const importReportQuery = (id: string) => queryOptions({
  queryKey: ['mind', 'import', id],
  queryFn: () => api<ImportReport>(`/api/mind/sources/${encodeURIComponent(id)}/report`),
  refetchInterval: ({ state: { data, error } }) => error && !data ? false
    : data?.undone?.back || data?.undone?.going ? LIVE : data && data.state !== 'stopped' && (data.state !== 'idle' || (data.source.scannedAt === null && !data.source.paused)) ? LIVE : CALM,
  retry: false,
});

/** What the files turned into. Asked for only while nothing is read, since every number still moves until then. */
export const importOutcomeQuery = (id: string, still: boolean) => queryOptions({
  queryKey: ['mind', 'import', id, 'outcome'],
  queryFn: () => api<ImportOutcome>(`/api/mind/sources/${encodeURIComponent(id)}/outcome`),
  enabled: still, refetchInterval: CALM, retry: false,
});

/** How far Lumen is with every source, and how many files could not be read. */
export const readingQuery = queryOptions({
  queryKey: ['mind', 'reading'],
  queryFn: () => api<Reading>('/api/mind/reading'),
  refetchInterval: ({ state: { data } }) => data?.sources.some(({ state }) => state === 'waiting' || state === 'looking' || state === 'reading') ? LIVE : CALM,
});
/** What came of the last imports, until the person closes it. */
export const importResultQuery = queryOptions({
  queryKey: ['mind', 'import-result'],
  queryFn: () => api<{ result: ImportResult | null }>('/api/mind/import'),
  refetchInterval: CALM,
});
export const closeImportResult = () => api<{ result: null }>('/api/mind/import/close', { method: 'POST' });
/** Every such file. It can be long, so it is asked for only when the person opens it. */
export const unreadQuery = queryOptions({
  queryKey: ['mind', 'unread'],
  queryFn: () => api<{ sources: UnreadSource[] }>('/api/mind/unread'),
  staleTime: 0,
});

/** Which records came from it, so Graph can show only the suggestions about them. */
export const sourceRecordsQuery = (id: string) => queryOptions({
  queryKey: ['mind', 'import', id, 'records'],
  queryFn: () => api<SourceRecords>(`/api/mind/sources/${encodeURIComponent(id)}/records`),
  refetchOnWindowFocus: true, retry: false,
});

/** Which model did what for it, as counted when it happened. */
export const importStepsQuery = (id: string) => queryOptions({
  queryKey: ['mind', 'import', id, 'steps'],
  queryFn: () => api<SourceSteps>(`/api/mind/sources/${encodeURIComponent(id)}/steps`),
  refetchInterval: CALM, retry: false,
});

/** The looks through it that found something new. */
export const importRunsQuery = (id: string) => queryOptions({
  queryKey: ['mind', 'import', id, 'runs'],
  queryFn: () => api<ImportRuns>(`/api/mind/sources/${encodeURIComponent(id)}/runs`),
  refetchInterval: CALM, retry: false,
});

export const importFilesQuery = (id: string, query: Omit<FileQuery, 'after'>) => infiniteQueryOptions({
  queryKey: ['mind', 'import', id, 'files', query],
  queryFn: ({ pageParam }) => {
    const search = new URLSearchParams(Object.entries({ ...query, after: pageParam }).filter((entry): entry is [string, string] => Boolean(entry[1])));
    return api<ImportFiles>(`/api/mind/sources/${encodeURIComponent(id)}/found?${search}`);
  },
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (page) => page.next ?? undefined,
  refetchInterval: ({ state }) => (state.data?.pages.length ?? 0) > 1 && !state.data!.pages.some(({ files }) => files.some(({ reading }) => reading)) ? false : CALM,
  placeholderData: (before) => before,
  retry: false,
});
