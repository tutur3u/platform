import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import { LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import { isLoopbackBaseURL, isSafeLocalModelId } from '../local-ai/catalog';
import type { FinderModel, Place } from '../review/types';
import { timesNone } from '../settings';
import { same } from './alternative';
import { KEPT_JOBS, type ModelJob } from './types';

/** Where a model runs. A server on this computer can also pass requests on to a cloud, which its model's name says. */
export function placeOf(store: Store, provider: string, model: string, local: boolean): Place {
  const server = LOCAL_PROVIDERS.find((item) => item.id === provider);
  if (!server) return local ? 'device' : 'cloud';
  if (!isSafeLocalModelId(model)) return 'cloud';
  return isLoopbackBaseURL(localBaseURL(store, server)) ? 'device' : 'network';
}

/** Where requests to a server the person runs go. A service has no address of its own here. */
export function addressOf(store: Store, provider: string) {
  const server = LOCAL_PROVIDERS.find((item) => item.id === provider);
  return server ? localBaseURL(store, server) : '';
}

/** A model on another computer in the network with the address of its server, as a page has to say it. */
export const withAddress = (store: Store, model: FinderModel | null): FinderModel | null =>
  model?.place === 'network' ? { ...model, address: addressOf(store, model.provider) } : model;

function saved(store: Store, generation: GenerationService, job: ModelJob): FinderModel | null {
  const provider = store.getSetting(`default.${job}.provider`);
  const known = provider && provider !== 'sample' ? generation.describe(provider) : null;
  const model = known && (store.getSetting(`default.${job}.model`)?.trim() || known.defaultModel);
  return provider && known && model ? { provider, label: known.label, model, place: placeOf(store, provider, model, known.local) } : null;
}

/** The model saved for a job. Suggestions and connections use the one for questions until they have their own. */
export function savedModel(store: Store, generation: GenerationService, job: ModelJob): FinderModel | null {
  return saved(store, generation, job) ?? (KEPT_JOBS.some((kept) => kept === job) ? saved(store, generation, 'ask') : null);
}

/** Whether a model still runs where it did. */
export function stillAt(store: Store, generation: GenerationService, { provider, model, place }: Omit<FinderModel, 'label'>) {
  const known = generation.describe(provider);
  return known !== null && placeOf(store, provider, model, known.local) === place;
}

/**
 * Call the returned function right before each request, and again once its key is there. It throws when the model
 * may not get records any more: another one was saved for the job, None was chosen for questions since, or its
 * server has another address. A model picked for one run alone has no job, so saving another one does not stop it.
 */
export function watchModel(store: Store, generation: GenerationService, model: FinderModel, job: ModelJob | null) {
  const [none, address] = [timesNone(store), addressOf(store, model.provider)];
  return () => {
    const now = job && savedModel(store, generation, job);
    if ((job && !now) || timesNone(store) !== none) throw new LumenError('suggest_no_model', 409);
    if ((now && !same(now, model)) || !stillAt(store, generation, model) || addressOf(store, model.provider) !== address) throw new LumenError('suggest_model_changed', 409);
  };
}
