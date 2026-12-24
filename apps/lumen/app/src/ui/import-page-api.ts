import { queryOptions } from '@tanstack/react-query';
import type { RemovalPlan } from '../mind/import-removal';
import type { Source } from '../mind/types';
import type { FolderCopy } from '../previews/keep-types';
import { api } from './api';
import { useMindAction } from './mind-api';

/**
 * Everything the page of one folder or zip shows and asks for. No part of the page knows an address or asks another file,
 * so that it can move to another app by writing this file again.
 */
export { importFilesQuery, importOutcomeQuery, importReportQuery, importRunsQuery, importStepsQuery } from './import-api';
export { useDeleteOne } from './lib/use-delete-one';
export { mindStatusQuery, useMindChanged, useMindSettings } from './mind-api';
export { usd } from './model-catalog-api';
export { useModelName } from './model-choice-api';
export { collectionsQuery } from './queries';
export { useWork, useWorkAction } from './work-api';

const of = (id: string) => `/api/mind/sources/${encodeURIComponent(id)}`;

/** What the person can ask for on the page. Each shows its own error and looks at everything again. */
export function useSourceActions(id: string) {
  const action = useMindAction();
  const send = (path: string, method?: string, body?: unknown) => action.mutateAsync({ path: `sources/${id}${path}`, method, body });
  return {
    busy: action.isPending,
    pause: (paused: boolean) => send('', 'PATCH', { paused }),
    retry: (only: { reason?: string; path?: string }) => send('/retry', 'POST', only),
    /** Reads or closes one file whose name says it may hold keys. */
    allow: (path: string, allowed: boolean, again: boolean) => send('/allow', 'POST', { path, allowed, ...(again && { again }) }),
    /** Reads one file that nobody needs as a rule. */
    readAnyway: (path: string) => send('/read-anyway', 'POST', { path }),
    /** The person's yes to the code of this source. */
    readCode: () => send('/code', 'POST', { read: true }),
    /** Looks at the sources now, not only at the next time. */
    look: () => action.mutateAsync({ path: 'run' }),
    /** Reads now what the person said yes to. While Autopilot is paused it does nothing else. */
    lookAsked: () => action.mutateAsync({ path: 'read' }),
  };
}

/** What would go and what would stay if its records were deleted now, or with `part` only those from code. Counted again while the question is open. */
export const removalQuery = (id: string, open: boolean, part?: 'code') => queryOptions({
  queryKey: ['mind', 'import', id, 'removal', part], queryFn: () => api<RemovalPlan>(`${of(id)}/removal${part ? `?of=${part}` : ''}`),
  enabled: open, refetchInterval: 2_000, staleTime: 0, gcTime: 0, retry: false,
});
/** `seen`: the token of the plan that the person agreed to. */
export const undoImport = (id: string, seen: string) => api(`${of(id)}/undo`, { method: 'POST', body: { seen } });
export const changeUndo = (id: string, what: 'put-back' | 'put-back/stop' | 'undo/stop') => api(`${of(id)}/${what}`, { method: 'POST', body: {} });
/** With `seen` its records go too. True while they still go, and the source goes with the last of them. */
export const disconnectSource = async (id: string, seen?: string) =>
  (await api<{ sources: Source[] }>(`${of(id)}${seen === undefined ? '' : `?records=true&seen=${seen}`}`, { method: 'DELETE' })).sources.some((source) => source.id === id);

/** Leaves code out. With `seen` the records that came from it go too, as in the plan the person agreed to. */
export const leaveCode = (id: string, seen?: string) => api(`${of(id)}/code`, { method: 'POST', body: { read: false, ...(seen !== undefined && { seen }) } });

const COPY_MS = 1_000;
/** Copies of the originals of all its files. */
export const folderCopyQuery = (id: string, known: boolean) => queryOptions({
  queryKey: ['mind', 'keep', id], queryFn: () => api<FolderCopy>(`${of(id)}/keep`), staleTime: 0, enabled: known,
  refetchInterval: ({ state }) => state.data?.running || state.data?.busy ? COPY_MS : false,
});
export const changeFolderCopy = (id: string, what: 'start' | 'stop') => api<FolderCopy>(`${of(id)}/keep`, { method: what === 'start' ? 'POST' : 'DELETE' });
