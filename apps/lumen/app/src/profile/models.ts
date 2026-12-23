import type { Store } from '../db/store';
import type { GenerationService } from '../generate/service';
import { LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import { isLoopbackBaseURL, isSafeLocalModelId } from '../local-ai/catalog';
import type { FinderModel, Place } from '../review/types';

/** Where a model runs. A local server can also pass requests on to a cloud, which its model's name says. */
function placeOf(store: Store, provider: string, model: string, local: boolean): Place {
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

const ORDER: Place[] = ['device', 'network', 'cloud'];

/** The models the person chose for questions and for writing, each once. One on this computer comes first, so it is what is used unless they pick another. */
export function chosenModels(store: Store, generation: GenerationService): FinderModel[] {
  const found = (['ask', 'generate'] as const).flatMap((task): FinderModel[] => {
    const provider = store.getSetting(`default.${task}.provider`);
    const known = provider && provider !== 'sample' ? generation.describe(provider) : null;
    const model = known && (store.getSetting(`default.${task}.model`)?.trim() || known.defaultModel);
    return provider && known && model ? [{ provider, label: known.label, model, place: placeOf(store, provider, model, known.local) }] : [];
  });
  return found.filter((item, index) => found.findIndex((other) => other.provider === item.provider && other.model === item.model) === index)
    .sort((a, b) => ORDER.indexOf(a.place) - ORDER.indexOf(b.place));
}

/** A model the person picked by its name although it is no default. Only one on this computer, so nothing leaves it. */
export function pickedModel(store: Store, generation: GenerationService, provider: string, model: string): FinderModel | null {
  const known = LOCAL_PROVIDERS.some(({ id }) => id === provider) ? generation.describe(provider) : null;
  return known && placeOf(store, provider, model, known.local) === 'device' ? { provider, label: known.label, model, place: 'device' } : null;
}
