import { type QueryClient, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef } from 'react';
import type { ChatScope } from '../chat/types';
import type { RecordData } from '../domain/fields';
import type { EventGroup } from '../mind/event-groups';
import type { Captured, EventKind, MindEvent, MindSettings, MindStatus, Overview, ProfileKind, SeenTerms, Source } from '../mind/types';
import type { DataQuestion, TourStop } from '../questions/types';
import { api, ApiError } from './api';
import { type Language, useI18n } from './i18n';
import { forgetErased, heardErasure } from './lib/forget-erased';
import { fileBase64 } from './lib/import-files';
import { useInvalidate } from './queries';

const working = (status?: MindStatus) => Boolean(status && status.phase !== 'idle' && status.phase !== 'paused');

export const mindStatusQuery = queryOptions({
  queryKey: ['mind', 'status'],
  queryFn: () => api<MindStatus>('/api/mind/status'),
  refetchInterval: (query) => working(query.state.data) ? 1_500 : 15_000,
  // A window in the background must also hear that a record was deleted for good.
  refetchIntervalInBackground: true,
});
export const overviewQuery = queryOptions({
  queryKey: ['mind', 'overview'],
  queryFn: () => api<Overview>('/api/mind/overview'),
  placeholderData: (before) => before,
});
export const sourcesQuery = queryOptions({
  queryKey: ['mind', 'sources'],
  queryFn: () => api<{ sources: Source[]; /** Whether folders and zips can be chosen in one window. */ together?: boolean; /** Whether something on this computer reads the words in pictures. */ pictures?: boolean }>('/api/mind/sources'),
});
export const profileQuery = queryOptions({
  queryKey: ['mind', 'profile'],
  queryFn: () => api<Record<ProfileKind, RecordData> & { complete: number }>('/api/mind/profile'),
});
/** Questions made from what is in these datasets, or in all of them. */
export const dataQuestionsQuery = (language: Language, collections?: string[]) => queryOptions({
  queryKey: ['mind', 'questions', language, collections],
  queryFn: () => api<DataQuestion[]>(`/api/mind/questions?${new URLSearchParams({ locale: language, ...(collections && { collections: collections.join(',') }) })}`),
});
/** Questions that go on from one answer, about the records it rests on. They are asked for anew when the chat gets other datasets. */
export const nextQuestionsQuery = (language: Language, turn: string, scope: ChatScope) => queryOptions({
  queryKey: ['mind', 'questions', 'after', language, turn, scope],
  queryFn: () => api<DataQuestion[]>(`/api/mind/questions?${new URLSearchParams({ locale: language, turn })}`),
});
/** The walk through what stands out. It is made anew each time it is opened, and stays as it is while somebody reads. */
export const tourQuery = (language: Language, collections?: string[]) => queryOptions({
  queryKey: ['mind', 'questions', 'tour', language, collections],
  queryFn: () => api<TourStop[]>(`/api/mind/questions/tour?${new URLSearchParams({ locale: language, ...(collections && { collections: collections.join(',') }) })}`),
  staleTime: Number.POSITIVE_INFINITY, gcTime: 0,
});
/** Takes a question away. It can be brought back for a moment. */
export function useRemoveQuestion() {
  const client = useQueryClient();
  const { t, errorMessage } = useI18n();
  const send = useMutation({
    mutationFn: ({ id, back }: { id: string; back?: boolean }) => api('/api/mind/questions', { method: 'POST', body: back ? { restore: id } : { remove: id } }),
    onSuccess: (_, { id, back }) => { if (!back) toast(t('ask.data.removed'), { duration: 10_000, action: { label: t('app.undo'), onClick: () => send.mutate({ id, back: true }) } }); },
    onSettled: () => client.invalidateQueries({ queryKey: ['mind'] }),
    onError: (error) => toast.error(errorMessage(error)),
  });
  return send;
}
export const timelinePage = (options: { show?: EventGroup; before?: number; limit?: number }) => {
  // What is shown as one row comes together, also when that makes the page longer.
  const query = new URLSearchParams({ whole: '1' });
  for (const [key, value] of Object.entries(options)) if (value) query.set(key, String(value));
  return api<{ events: MindEvent[]; activity: { day: string; kind: EventKind; count: number }[] }>(`/api/mind/timeline?${query}`);
};

/** Reads everything again that a change to sources, links or captured records can touch. */
export function useMindChanged() {
  const client = useQueryClient();
  const invalidate = useInvalidate();
  return () => Promise.all([invalidate(), client.invalidateQueries({ queryKey: ['mind'] })]);
}

/** Keeps every page current while background work adds and links records. */
export function useMindSync() {
  const { t, language } = useI18n();
  const status = useQuery(mindStatusQuery);
  const changed = useMindChanged();
  const pass = status.data?.lastPass;
  const seen = useRef<number | undefined>(undefined);
  const opened = useRef(Date.now());
  const client = useQueryClient();
  const erased = status.data?.erased;
  useEffect(() => {
    if (erased) void forgetErased(client, erased);
  }, [client, erased]);
  useEffect(() => {
    if (!pass) return;
    // A page opened during the first pass hears about it too, but not about one from before. The pages of the sources say it themselves, and the message would lie on them.
    if (pass.cut && !location.hash.startsWith('#/explorer/sources') && seen.current !== pass.at && pass.at > opened.current) toast.warning(t('auto.cut', { n: pass.cut }), { duration: 20_000 });
    if (seen.current !== undefined && seen.current !== pass.at && (pass.read || pass.linked)) void changed();
    seen.current = pass.at;
  }, [pass, changed, t]);
  useEffect(() => {
    void api('/api/mind/settings', { method: 'PUT', body: { locale: language } }).catch(() => {
      // Only the language of written summaries depends on it.
    });
  }, [language]);
}

export function useMindSettings() {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  return useMutation({
    mutationFn: (settings: Partial<MindSettings> & { seen?: SeenTerms }) => api('/api/mind/settings', { method: 'PUT', body: settings }),
    onSettled: () => client.invalidateQueries({ queryKey: ['mind'] }),
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/** One write to the engine, then a fresh view of everything. */
/** Browsers send at most 64 KB for a page that is gone. Anything larger is sent the usual way. */
export const outlives = (body: unknown) => new Blob([JSON.stringify(body)]).size < 60_000;

export function useMindAction() {
  const { errorMessage } = useI18n();
  const changed = useMindChanged();
  return useMutation({
    mutationFn: ({ path, method = 'POST', body = {}, leaving }: { path: string; method?: string; body?: unknown; /** Sent while the page goes away, so it has to outlive it. */ leaving?: boolean }) =>
      api<unknown>(`/api/mind/${path}`, { method, body: method === 'DELETE' ? undefined : body, keepalive: leaving && outlives(body) }),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: changed,
  });
}

export const capture = (text: string, as?: Exclude<Captured['kind'], 'ask'>, heard?: string) =>
  api<Captured>('/api/mind/capture', { method: 'POST', body: { text, as, heard } });

/** Saves words that quote something or were a record. Lumen refuses them when it was deleted for good and this window has not heard of it. */
export async function captureHeard(client: QueryClient, text: string, as?: Exclude<Captured['kind'], 'ask'>) {
  try {
    return await capture(text, as, heardErasure());
  } catch (error) {
    if (error instanceof ApiError && error.code === 'quote_erased') {
      const status = await client.fetchQuery({ ...mindStatusQuery, staleTime: 0 }).catch(() => undefined);
      // What the window holds is gone at once. Reading everything again need not be waited for.
      if (status) void forgetErased(client, status.erased);
    }
    throw error;
  }
}

const CHUNK = 6 * 1024 * 1024;
export const isZip = (file: File) => /\.zip$/i.test(file.name);

export interface AddedFile { record?: { id: string; collectionId: string; title: string }; cut?: boolean; /** The zip, as a source of its own. */ source?: string }

/** Says that a file was dropped which Lumen cannot read, so it stands in the list of those with its reason. */
export const noteFile = (path: string, size: number) =>
  api<AddedFile>('/api/mind/files', { method: 'POST', body: { name: path.split('/').at(-1)!.slice(0, 300), size, ...(path.includes('/') && { folder: path }) } });

/** Sends one file. A zip becomes a source that is read in the background; anything else becomes a record now. `folder` is its place in a dropped folder. */
export async function addFile(file: File, folder?: string): Promise<AddedFile> {
  if (folder || !isZip(file)) return api<AddedFile>('/api/mind/files', { method: 'POST', body: { name: file.name, data: await fileBase64(file), folder, locale: globalThis.document?.documentElement.lang || undefined } });
  let id: string | undefined;
  let source: string | undefined;
  for (let offset = 0; offset < Math.max(1, file.size); offset += CHUNK) {
    const part = new File([file.slice(offset, offset + CHUNK)], file.name);
    const reply = await api<{ id: string; sources?: Source[] }>('/api/mind/sources/upload', { method: 'POST',
      body: { id, name: file.name, offset, data: await fileBase64(part), last: offset + CHUNK >= file.size } });
    id = reply.id;
    source = reply.sources?.find(({ path }) => path.endsWith(`${reply.id}.zip`))?.id;
  }
  return { source };
}
