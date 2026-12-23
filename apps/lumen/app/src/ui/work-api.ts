import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import { GEMMA } from '../embeddings/gemma-config';
import type { WorkDetails } from '../work/details';
import { WAITS, type Work, type WorkAction, type WorkJob } from '../work/types';
import { api, ApiError } from './api';
import { useI18n } from './i18n';
import { modelTitle } from './lib/local-model-list';
import { actOnOwn, useOwnWork } from './lib/own-work';
import { allFiles, firstJob, percentDone, signOf } from './lib/work-view';

const LIVE = 1_000;
const CALM = 4_000;
/** How long the sign says that work is done. */
const DONE_MS = 5_000;

/** Under `mind`, so that it is asked again after everything that can start work. */
export const workQuery = queryOptions({
  queryKey: ['mind', 'work'],
  queryFn: () => api<Work>('/api/work'),
  refetchInterval: ({ state: { data } }) => data?.jobs.some(({ state, why }) => state === 'working' || why === 'soon' || why === 'turn') ? LIVE : CALM,
});

/** What failed and what ended lately. Asked for only while the list is open. */
export const workDetailsQuery = queryOptions({ queryKey: ['mind', 'work', 'details'], queryFn: () => api<WorkDetails>('/api/work/details'), staleTime: 0, refetchInterval: CALM });

const ENGINES: Record<string, string> = { builtin: GEMMA.name, ollama: 'Ollama', lmstudio: 'LM Studio' };
const NONE: WorkJob[] = [];

/** Everything that takes time now, what stands for it, and how the files are. */
export function useWork() {
  const data = useQuery(workQuery).data;
  const own = useOwnWork();
  const jobs = own.length ? [...own, ...data?.jobs ?? NONE] : data?.jobs ?? NONE;
  const first = firstJob(jobs);
  const working = first?.state === 'working';
  const before = useRef(false);
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    const was = before.current;
    before.current = working;
    if (working || !was) { setEnded(false); return; }
    setEnded(true);
    const timer = setTimeout(() => setEnded(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [working]);
  return { known: data !== undefined, jobs, first, files: data?.files, sign: signOf(first, ended) };
}

export function useWorkAction() {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: WorkAction }) => {
      if (!actOnOwn(id, action)) client.setQueryData(workQuery.queryKey, await api<Work>('/api/work', { method: 'POST', body: { id, action } }));
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => client.invalidateQueries({ queryKey: ['mind'] }),
  });
}

/** Opens the files again that could not be read for one reason. */
export function useWorkAgain() {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  return useMutation({
    mutationFn: async (reason: string) => client.setQueryData(workQuery.queryKey, await api<Work>('/api/work/again', { method: 'POST', body: { reason } })),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => client.invalidateQueries({ queryKey: ['mind'] }),
  });
}

/** Work in words, the same ones everywhere. */
export function useWorkWords() {
  const { t, language, errorMessage } = useI18n();
  const number = (value: number) => value.toLocaleString(language);
  const name = ({ id, kind, name: given }: WorkJob) => {
    if (kind !== 'model' && kind !== 'speech') return given;
    const engine = id.slice(kind.length + 1);
    return ENGINES[engine] && (engine === 'builtin' || !given) ? ENGINES[engine] : given && engine !== 'builtin' && kind === 'model' ? modelTitle(given, undefined, engine as 'ollama' | 'lmstudio') : given;
  };
  const title = (job: WorkJob) => {
    const named = name(job);
    return named && job.kind !== 'mind' ? t(`work.named.${job.kind === 'read' || job.kind === 'add' || job.kind === 'model' || job.kind === 'speech' ? job.kind : 'other'}`, { name: named }) : t(`work.kind.${job.kind}`);
  };
  /** Why it waits or cannot go on. */
  const why = ({ why: code }: WorkJob) => {
    const wait = WAITS.find((item) => item === code);
    return wait ? t(`work.why.${wait}`) : code ? errorMessage(new ApiError(code)) : t('work.state.waiting');
  };
  const count = (job: WorkJob) => {
    const { done, total, unit } = job;
    if (done === undefined) return undefined;
    if (total === undefined) return unit === 'files' && done > 0 ? t(done === 1 ? 'work.soFarOne' : 'work.soFar', { n: number(done) }) : undefined;
    return unit === 'bytes' ? `${percentDone(job)}%` : t(unit === 'files' ? 'work.files' : 'work.records', { done: number(done), total: number(total) });
  };
  const left = ({ state, secondsLeft }: WorkJob) => {
    if (state !== 'working' || secondsLeft === undefined) return undefined;
    const minutes = Math.round(secondsLeft / 60);
    return secondsLeft < 60 ? t('work.leftLess') : t(minutes === 1 ? 'work.leftOne' : 'work.left', { n: number(minutes) });
  };
  /** "113 of 150 files, about 1 minute left" */
  const detail = (job: WorkJob) => {
    const state = job.state === 'paused' ? t('work.state.paused') : job.state === 'waiting' || job.state === 'attention' ? why(job) : undefined;
    return [state, count(job), left(job)].filter(Boolean).join(', ');
  };
  const says = (job: WorkJob) => { const more = detail(job); return more ? `${title(job)}: ${more}` : title(job); };
  /** What there is to say while nothing goes on. "Up to date" only when every file was read. */
  const quiet = (files: Work['files'] | undefined) => files?.unread ? t('work.unread', { read: number(files.read), all: number(allFiles(files)), n: number(files.unread) }) : t('auto.phase.idle');
  return { t, language, title, detail, says, quiet, why, count, left };
}
