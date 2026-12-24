import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { describeLocal, LOCAL_PROVIDERS, localBaseURL, type LocalProvider } from '../llm/local';
import type { Fetch } from '../net/pinned-fetch';
import { findInstalledModel, isLeftOut } from './catalog';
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
    if (provider && isLeftOut(model)) throw new LumenError('local_model_left_out', 409);
    const key = JSON.stringify([providerId, model]);
    if (!kinds.has(key)) kinds.set(key, askKind(store, provider, model, fetcher));
    const kind = await kinds.get(key);
    if (kind && (kind === 'embedding') !== (task === 'embeddings')) throw new LumenError('local_model_purpose', 409);
  }
}

/**
 * When a project opens: a model for questions that Lumen leaves out is forgotten, so Lumen asks for another one.
 * The choices for other work stay, and each is refused when it is used. Without one of its own that work would
 * follow the model for questions or the one used last, which can be on the internet.
 */
export function dropLeftOut(store: Store) {
  const [provider, model] = ['default.ask.provider', 'default.ask.model'] as const;
  if (!LOCAL_PROVIDERS.some((item) => item.id === store.getSetting(provider)) || !isLeftOut(store.getSetting(model))) return;
  // Without rows of its own a project would go on with the model for all, which can be on the internet.
  if (store.shared?.settled() && store.shared.isOwn('models')) store.shared.keepOwn('models');
  store.db.transaction(() => { for (const key of [provider, model]) store.setSetting(key, null); })();
}

/** A clear name needs no request. Otherwise the server is asked. */
async function askKind(store: Store, provider: LocalProvider | undefined, model: string, fetcher?: Fetch) {
  const named = kindFromName(model);
  if (named || !provider) return named;
  const { models } = await describeLocal(provider, localBaseURL(store, provider), fetcher);
  return findInstalledModel(provider.id, models, model)?.kind;
}
