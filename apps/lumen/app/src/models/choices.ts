import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import { describeLocal, LOCAL_PROVIDERS, localBaseURL } from '../llm/local';
import { isSafeLocalModelId } from '../local-ai/catalog';
import { kindFromName } from '../local-ai/model-facts';
import type { ModelCatalog } from '../model-catalog/service';
import type { CatalogModel, CatalogSnapshot } from '../model-catalog/types';
import type { Fetch } from '../net/pinned-fetch';
import type { FinderModel, Place } from '../review/types';
import { timesNone } from '../settings';
import { placeOf, savedModel, stillAt, watchModel } from './saved';
import { MODEL_JOBS, type ModelJob, type ModelList, type ReadyModel, type UnreadySource } from './types';

/** Prices for another way of asking, listed like models. A provider does not answer to these names. */
const VARIANT = /-(?:batch|fast)$/;
const writes = ({ model, capabilities }: CatalogModel) => capabilities.includes('structured-output') && !VARIANT.test(model)
  && !capabilities.some((item) => item === 'image-generation' || item === 'video-generation');

interface Services { store: Store; generation: GenerationService; catalog: ModelCatalog; localFetch?: Fetch }

/** The models a person can pick for one action, and the check that a picked one is among them. */
export class ModelChoices {
  constructor(private readonly services: Services, private readonly desktopPicker?: CatalogSnapshot) {}

  /** Reads names only. No model is loaded and nothing is sent to one. */
  async list(): Promise<ModelList> {
    const { store, generation, catalog } = this.services;
    const saved = this.desktopPicker ? await catalog.forPicker() : catalog.get();
    const loaded = saved.updatedAt > 0 && saved.models.length > 0;
    const list = this.desktopPicker && !loaded ? this.desktopPicker : saved;
    const known = list.models;
    const usual = Object.fromEntries(MODEL_JOBS.map((job) => [job, savedModel(store, generation, job)])) as Record<ModelJob, FinderModel | null>;
    const chosen = Object.values(usual).flatMap((item) => item ?? []);
    const reads = [usual.suggest, usual.connect, usual.ask];
    const found = await Promise.all((await generation.providers()).filter((item) => item.canAnswer).map(async (source): Promise<{ models: ReadyModel[]; more?: UnreadySource }> => {
      const { id: provider, label } = source;
      const among = (list: readonly (FinderModel | null)[], model: string) => list.some((item) => item?.provider === provider && item.model === model);
      const mark = (model: string) => ({ ...((among(chosen, model) || model === source.defaultModel) && { first: true }), ...(among(reads, model) && { reads: true }) });
      if (source.local) {
        const models = source.ready ? await this.installed(provider) : [];
        return {
          models: models.map(({ id: model, name, loaded, sizeBytes }) => ({
            provider, label, model, place: placeOf(store, provider, model, true), ...(name && { name }), ...(loaded && { loaded }), ...(sizeBytes && { sizeBytes }), ...mark(model),
          })),
          ...(!models.length && { more: { provider, label, need: 'setup' as const } }),
        };
      }
      if (!source.ready) return { models: [], more: { provider, label, need: source.checking ? 'wait' : 'key' } };
      const listed = known.filter((item) => item.provider === provider);
      const ids = [
        source.defaultModel, ...chosen.filter((item) => item.provider === provider).map((item) => item.model),
        ...listed.filter(writes).map((item) => item.model)
          .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })),
      ];
      const offered = [...new Set(ids)].filter((model) => model && kindFromName(model) !== 'embedding');
      const names = new Map(offered.map((model) => [model, listed.find((item) => item.model === model)?.name.trim().replace(/\s+/g, ' ')]));
      const looks = [...names.values()].map((name) => name?.toLowerCase());
      return { models: offered.map((model) => {
        const found = names.get(model);
        // Two models that look the same can differ in price, so both go by their own ids.
        const name = looks.filter((other) => other === found?.toLowerCase()).length > 1 ? undefined : found;
        return { provider, label, model, place: 'cloud' as const, ...(name && { name }), ...mark(model) };
      }) };
    }));
    const result: ModelList = { models: found.flatMap((item) => item.models), more: found.flatMap((item) => item.more ?? []), usual };
    if (this.desktopPicker) {
      result.catalogSource = loaded ? 'loaded' : known.length ? 'packed' : 'none';
      result.catalogUpdatedAt = known.length ? list.updatedAt : 0;
    }
    return result;
  }

  private async installed(id: string) {
    const provider = LOCAL_PROVIDERS.find((item) => item.id === id);
    if (!provider) return [];
    const { models } = await describeLocal(provider, localBaseURL(this.services.store, provider), this.services.localFetch);
    return models.filter((model) => model.kind !== 'embedding' && isSafeLocalModelId(model.id));
  }

  /**
   * The model a person picked for one run, as it is now. Refused when it is not among those the list
   * shows, or runs somewhere else than they were told. None chosen for questions while the servers are asked stops it too.
   */
  async check({ provider, model, place }: { provider: string; model: string; place: Place }): Promise<FinderModel> {
    const none = timesNone(this.services.store);
    const found = (await this.list()).models.find((item) => item.provider === provider && item.model === model);
    if (timesNone(this.services.store) !== none) throw new LumenError('suggest_no_model', 409);
    if (!found) throw new LumenError('model_not_ready', 409);
    if (found.place !== place) throw new LumenError('suggest_model_changed', 409);
    return { provider, label: found.label, model, place };
  }

  /** Whether a model still runs where it did, asked right before records are sent. */
  still(model: Omit<FinderModel, 'label'>) { return stillAt(this.services.store, this.services.generation, model); }

  /** See `watchModel`. */
  watch(model: FinderModel, job: ModelJob | null) { return watchModel(this.services.store, this.services.generation, model, job); }
}
