import {
  type QueryClient,
  queryOptions,
  useQueryClient,
} from '@tanstack/react-query';
import { useState } from 'react';
import type {
  AiModelsAnswer,
  AiModelsState,
  KeyProvider,
  ModelName,
  ProviderKeys,
} from '../../../../../src/shared/ai-models';
import type { MessageKey } from '../../i18n/en';
import { call } from '../../this-mac';
import { en } from '../texts/models';

/** One call to this Mac. After a lock it may be done, and that is said. */
async function ask<Value>(
  name: string,
  values: object = {}
): Promise<AiModelsAnswer<Value>> {
  const answer = await call(name, values);
  return answer.ok
    ? (answer.value as AiModelsAnswer<Value>)
    : { code: answer.why === 'unknown' ? 'unknown' : 'failed' };
}

export const models = {
  state: () => ask<AiModelsState>('models.state'),
  turnOn: () => ask<null>('models.turnOn'),
  choose: (chosen: ModelName | null) => ask<null>('models.choose', { chosen }),
  /** Opens a window of the app itself. The key never comes here. */
  addKey: (provider: KeyProvider, label: string) =>
    ask<{ id: string }>('keys.add', { provider, label }),
  /** The old key stays until the new one is saved. */
  replaceKey: (provider: KeyProvider, id: string, label: string) =>
    ask<{ removed: boolean }>('keys.replace', { provider, id, label }),
  useKey: (provider: KeyProvider, id: string) =>
    ask<null>('keys.use', { provider, id }),
  renameKey: (provider: KeyProvider, id: string, label: string) =>
    ask<null>('keys.rename', { provider, id, label }),
  removeKey: (provider: KeyProvider, id: string) =>
    ask<{ removed: boolean }>('keys.remove', { provider, id }),
};

/** What the state couldn't be read for. */
export class NoState extends Error {}

export const modelsQuery = queryOptions({
  queryKey: ['settings-mac', 'models'],
  queryFn: async () => {
    const answer = await ask<AiModelsState>('models.local');
    if ('code' in answer) throw new NoState(answer.code);
    return answer.value;
  },
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
});

/**
 * The last full list. While a new one is looked for, the choices stay as they
 * were instead of leaving the page and coming back.
 */
export const LAST_MODELS = ['settings-mac', 'models-last'] as const;

/** The words for a code, or null when the person said no themselves. */
export function wordsFor(code: string): MessageKey | null {
  if (code === 'cancelled') return null;
  const key = `aiModels.${code}`;
  return Object.hasOwn(en, key) ? (key as MessageKey) : 'aiModels.failed';
}

/** Each choice in the list has one word, and a page never puts them together. */
export const wordOf = ({ provider, model }: ModelName) =>
  `${provider}/${model}`;

/** The first name of the form "Key 2" that no key of this service has. */
export function freeName(
  { keys }: Pick<ProviderKeys, 'keys'>,
  name: (n: number) => string
): string {
  const taken = new Set(keys.map(({ label }) => label.toLocaleLowerCase()));
  let n = 1;
  while (taken.has(name(n).toLocaleLowerCase())) n += 1;
  return name(n);
}

export const readModelsAgain = (client: QueryClient) =>
  client.invalidateQueries({ queryKey: modelsQuery.queryKey });

/** One change at a time. Then the page reads again what is so. */
export function useChange() {
  const client = useQueryClient();
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  async function change<Value>(
    work: () => Promise<AiModelsAnswer<Value>>
  ): Promise<{ value: Value } | null> {
    if (isBusy) return null;
    setIsBusy(true);
    setProblem(null);
    const answer = await work();
    await readModelsAgain(client);
    setIsBusy(false);
    if (!('code' in answer)) return answer;
    setProblem(wordsFor(answer.code));
    return null;
  }
  return { isBusy, problem, setProblem, change };
}
export type Changing = ReturnType<typeof useChange>;
