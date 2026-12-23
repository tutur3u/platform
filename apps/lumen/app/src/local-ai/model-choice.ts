import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { describeLocal, LOCAL_PROVIDERS, localBaseURL, type LocalProvider } from '../llm/local';
import type { Fetch } from '../net/pinned-fetch';
import { findInstalledModel } from './catalog';
import { kindFromName, type ModelKind } from './model-facts';

const TASKS = ['default.generate', 'default.ask', 'default.suggest', 'default.connect', 'embeddings'] as const;

/**
 * Refuses a model that cannot do the task it is chosen for: one made to compare texts cannot
 * write or answer, and one that writes cannot index records. A server that is off, or does not
 * say, leaves only a clear name to go by.
 */
export async function checkModelChoice(store: Store, values: unknown, fetcher?: Fetch) {
  if (typeof values !== 'object' || values === null) return;
  const changes = values as Record<string, unknown>;
  const kinds = new Map<string, Promise<ModelKind | undefined>>();
  for (const task of TASKS) {
    const [providerKey, modelKey] = [`${task}.provider`, `${task}.model`];
    if (!Object.hasOwn(changes, providerKey) && !Object.hasOwn(changes, modelKey)) continue;
    const providerId = Object.hasOwn(changes, providerKey) ? changes[providerKey] : store.getSetting(providerKey);
    const model = Object.hasOwn(changes, modelKey) ? changes[modelKey] : store.getSetting(modelKey);
    if (typeof model !== 'string' || !model || typeof providerId !== 'string') continue;
    const provider = LOCAL_PROVIDERS.find((item) => item.id === providerId);
    const key = JSON.stringify([providerId, model]);
    if (!kinds.has(key)) kinds.set(key, askKind(store, provider, model, fetcher));
    const kind = await kinds.get(key);
    if (kind && (kind === 'embedding') !== (task === 'embeddings')) throw new LumenError('local_model_purpose', 409);
  }
}

/** A clear name needs no request. Otherwise the server is asked. */
async function askKind(store: Store, provider: LocalProvider | undefined, model: string, fetcher?: Fetch) {
  const named = kindFromName(model);
  if (named || !provider) return named;
  const { models } = await describeLocal(provider, localBaseURL(store, provider), fetcher);
  return findInstalledModel(provider.id, models, model)?.kind;
}
