import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { LocalProject } from '../workspaces/catalog';
import type { SampleContents, SampleList } from '../samples/types';
import { api, apiBlob, ApiError } from './api';
import { workspacesQuery } from './components/project-settings';

export const samplesQuery = queryOptions({ queryKey: ['samples'], queryFn: () => api<SampleList>('/api/samples'), staleTime: 0,
  // While something is downloaded, by whichever window.
  refetchInterval: ({ state }) => state.data?.packs.some(({ download }) => download?.state === 'loading' || download?.state === 'waiting') ? 500 : false,
});

const address = (id: string, part: 'text' | 'file' | 'table', path: string) => `/api/samples/${id}/${part}?${new URLSearchParams({ path })}`;
export const sampleTextQuery = (id: string, path: string) => queryOptions({
  queryKey: ['samples', id, path], queryFn: ({ signal }) => api<{ text: string }>(address(id, 'text', path), { signal }), staleTime: Infinity, retry: false,
});
export const sampleBytes = async (id: string, path: string) => (await apiBlob(address(id, 'file', path))).arrayBuffer();

/** A picture or a video, let go of soon after it was looked at. */
export const sampleBytesQuery = (id: string, path: string) => queryOptions({ queryKey: ['samples', id, path, 'bytes'], queryFn: () => sampleBytes(id, path), staleTime: Infinity, gcTime: 30_000, retry: false });

/** The project of this window when it holds made-up files, and the project to go back to. */
export function useSampleHere() {
  const list = useQuery(workspacesQuery).data;
  const projects = list?.workspaces.flatMap((item) => item.projects) ?? [];
  const here: LocalProject | undefined = projects.find(({ id, sample }) => sample && id === list?.current);
  const own = projects.find(({ id, sample }) => !sample && id === list?.root) ?? projects.find(({ sample }) => !sample);
  return { here, own, root: list?.root };
}

/** The pack in the project of this window. */
export function useSamplePack() {
  const { here } = useSampleHere();
  return useQuery({ ...samplesQuery, enabled: Boolean(here) }).data?.packs.find(({ id }) => id === here?.sample);
}

/** The questions of the pack in this window, in the language of the interface where it has any. Empty outside of a sample project, and undefined until that is known. */
export function useSampleQuestions(language: 'en' | 'vi') {
  const projects = useQuery(workspacesQuery);
  const { here } = useSampleHere();
  const packs = useQuery({ ...samplesQuery, enabled: Boolean(here) });
  if (projects.isPending || (here && packs.isPending)) return undefined;
  const questions = packs.data?.packs.find(({ id }) => id === here?.sample)?.questions ?? [];
  const own = questions.filter((question) => question.language === language);
  return own.length ? own : questions;
}

const WAIT = 2_500;
/** Every file of a pack. While Lumen still reads them in their project, it is asked again. */
export const sampleFilesQuery = (id: string, wait = WAIT) => queryOptions({
  queryKey: ['samples', id, 'files'], queryFn: ({ signal }) => api<SampleContents>(`/api/samples/${id}/files`, { signal }), staleTime: 0,
  refetchInterval: ({ state }) => state.data?.files.some(({ waiting }) => waiting) ? wait : false,
});
export const sampleTable = (id: string, path: string) => address(id, 'table', path);

const ABOUT = 'lumen-sample-about';
/** The chat about a record begins in its own project, so the address of the other project takes the record along. */
export function leaveAbout(project: string, record: string) {
  try { sessionStorage.setItem(ABOUT, JSON.stringify([project, record])); } catch { /* Then the record opens without the chat. */ }
}
export function takeAbout(project: string): string | undefined {
  try {
    const [to, record] = JSON.parse(sessionStorage.getItem(ABOUT) ?? '[]') as unknown[];
    sessionStorage.removeItem(ABOUT);
    return to === project && typeof record === 'string' ? record : undefined;
  } catch { return undefined; }
}

/** Lumen can find out while somebody looks at a file that the files are damaged or gone. The list is asked again then, and says so. */
export function usePackGone(open: boolean) {
  const client = useQueryClient();
  useEffect(() => !open ? undefined : client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error' && event.action.error instanceof ApiError && event.action.error.code === 'sample_away')
      void client.invalidateQueries({ queryKey: samplesQuery.queryKey, exact: true });
  }), [client, open]);
}
