import {
  type QueryClient,
  queryOptions,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import type {
  ModelName,
  OwnJob,
  ReadyModel,
} from '../../../../../src/shared/ai-models';
import type {
  BackgroundPart,
  LocalMachine,
  LocalModel,
  LocalModelsAnswer,
  LocalModelsState,
  LocalServiceId,
  LocalWork,
} from '../../../../../src/shared/local-models';
import { leastFor } from '../../../local-ai/catalog';
import { type MemoryFit, memoryFit } from '../../../local-ai/memory-fit';
import { measuredFor } from '../../../local-ai/recommendations';
import type { MessageKey } from '../../i18n/en';
import { modelTitle } from '../../lib/local-model-list';
import { call } from '../../this-mac';
import { en } from '../texts/local-models';
import { modelsQuery, NoState } from './models-calls';

async function ask<Value>(
  name: string,
  values: object = {}
): Promise<LocalModelsAnswer<Value>> {
  const answer = await call(`localModels.${name}`, values);
  return answer.ok
    ? (answer.value as LocalModelsAnswer<Value>)
    : { code: answer.why === 'unknown' ? 'unknown' : 'failed' };
}

type One = { service: LocalServiceId; model: string };
const one =
  (name: string) =>
  ({ service, model }: One) =>
    ask<null>(name, { service, model });
export const localModels = {
  load: one('load'),
  unload: one('unload'),
  /** Goes on with the parts that are there. */
  download: one('download'),
  pause: one('pause'),
  forget: one('forget'),
  /** The app asks the person itself. */
  delete: one('delete'),
  start: (service: LocalServiceId) => ask<null>('start', { service }),
  open: (service: LocalServiceId) => ask<null>('openService', { service }),
  assign: (job: OwnJob, chosen: ModelName | null) =>
    ask<null>('assign', { job, chosen }),
  background: (part: BackgroundPart, on: boolean) =>
    ask<null>('background', { part, on }),
};

const STATE = ['settings-mac', 'local-models'] as const;
const WORK = ['settings-mac', 'local-models-work'] as const;

const read = async <Value>(name: string): Promise<Value> => {
  const answer = await ask<Value>(name);
  if ('code' in answer) throw new NoState(answer.code);
  return answer.value;
};
export const localModelsQuery = queryOptions({
  queryKey: STATE,
  queryFn: () => read<LocalModelsState>('state'),
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
});

/** The words for a code, or null when the person said no themselves. */
export function localWordsFor(code: string): MessageKey | null {
  if (code === 'cancelled') return null;
  // `paused` is also what a download can be.
  const key = `localModels.${code === 'paused' ? 'paused_engine' : code}`;
  return Object.hasOwn(en, key) ? (key as MessageKey) : 'localModels.failed';
}

const POLL_MS = 1_000;
/** What is under way. It is looked at each second, and only while there is something. */
export function useLocalWork(state: LocalModelsState | undefined): LocalWork {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: WORK,
    queryFn: async () => {
      const before = client.getQueryData<LocalWork>(WORK) ?? state;
      const now = await read<LocalWork>('jobs');
      // Something has ended, so there may be another model or another one is on.
      if (before?.busy.some((id) => !now.busy.includes(id)))
        void readAgain(client);
      return now;
    },
    enabled: state !== undefined,
    staleTime: POLL_MS,
    retry: false,
    refetchInterval: ({ state: { data: now } }) =>
      now?.busy.length ? POLL_MS : false,
  });
  return data ?? state ?? { downloads: [], loads: [], busy: [] };
}

const readAgain = (client: QueryClient) =>
  Promise.all([
    client.invalidateQueries({ queryKey: STATE }),
    client.invalidateQueries({ queryKey: modelsQuery.queryKey }),
  ]);

/** One change at a time, with its problem beside what it was about. */
export function useLocalChange() {
  const client = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<{
    about: string;
    words: MessageKey;
  } | null>(null);
  async function change(
    about: string,
    work: () => Promise<LocalModelsAnswer<unknown>>
  ): Promise<boolean> {
    if (isBusy) return false;
    setIsBusy(true);
    setProblem(null);
    const answer = await work();
    await Promise.all([
      client.invalidateQueries({ queryKey: STATE }),
      client.invalidateQueries({ queryKey: WORK }),
    ]);
    setIsBusy(false);
    const words = 'code' in answer ? localWordsFor(answer.code) : null;
    if (words) setProblem({ about, words });
    return 'value' in answer;
  }
  return { isBusy, problem, change };
}
export type LocalChanging = ReturnType<typeof useLocalChange>;

export const nameOfModel = (
  service: LocalServiceId,
  { id, name }: Pick<LocalModel, 'id' | 'name'>
) => modelTitle(id, { ...(name && { name }) }, service);

/** Whether it fits into the memory of this Mac, as far as that can be told. */
export function fitOf(
  model: Pick<LocalModel, 'id'> & Partial<LocalModel>,
  machine: LocalMachine
): MemoryFit | null {
  const { id, sizeBytes, kind, context, maxContext, contextBytes } = model;
  if (!sizeBytes) return null;
  const measured = measuredFor(id);
  const leastBytes = leastFor(id);
  const need = {
    ...{ sizeBytes },
    ...(kind && { kind }),
    ...(context && { context }),
    ...(maxContext && { maxContext }),
    ...(contextBytes && { contextBytes }),
    ...(measured && { measured }),
    ...(leastBytes && { leastBytes }),
  };
  return memoryFit(need, machine).fit;
}

/** Each service that isn't on this Mac, with the models it offers. */
export function awayServices(models: readonly ReadyModel[]) {
  const away = new Map<string, { label: string; names: string[] }>();
  for (const { provider, label, place, name, model } of models) {
    if (place === 'device' || place === 'unsure') continue;
    const { names = [] } = away.get(provider) ?? {};
    away.set(provider, { label, names: [...names, name ?? model] });
  }
  return [...away].map(([provider, one]) => ({ provider, ...one }));
}
