import type { PageRef } from '../chat-page/types';
import { readApart } from '../data/text-extract';
import type { RawStore } from '../data/raw-store';
import type { SmallPicture } from '../data/small-picture';
import type { Store } from '../db/store';
import type { GenerationService } from '../generate/service';
import type { ModelPicture } from '../generate/types';
import type { ModelCatalog } from '../model-catalog/service';
import { placeOf } from '../models/saved';
import type { PicturesTo } from './types';

/** The longest side of the copy a model gets. Larger ones are made smaller by the providers too. A model here has less room. */
const SIDE = { cloud: 1_568, network: 1_120, device: 1_120 } as const;

interface Parts { store: Store; raw: Pick<RawStore, 'detail' | 'path'>; generation: Pick<GenerationService, 'describe' | 'sees'>; catalog: Pick<ModelCatalog, 'get'> }

/**
 * Pictures that go to the model with a question. They go only to the one the person was told about right above Send:
 * another model, or the same one somewhere else, gets the words as before and no picture.
 */
export class QuestionPictures {
  constructor(private readonly parts: Parts) {}

  /** Who would look at a picture. Undefined for a model that is not known to see: then nobody does. */
  async to(provider: string, model: string): Promise<PicturesTo | undefined> {
    const { store, generation, catalog } = this.parts;
    const known = generation.describe(provider);
    if (!known) return undefined;
    // A dated version of a model sees what the model sees.
    const listed = (id: string) => catalog.get().models.some((item) => item.provider === provider && item.model === id && item.capabilities.includes('vision'));
    const sees = known.local ? await generation.sees(provider, model) : listed(model) || listed(model.replace(/-(?:\d{8}|\d{4}-\d\d-\d\d)$/, ''));
    return sees ? { provider, model, place: placeOf(store, provider, model, known.local) } : undefined;
  }

  /** Small copies of the pictures among a question's files, by record. One that cannot be read is not in it. Nothing is written anywhere. */
  async load(page: PageRef | undefined, told: PicturesTo, asked: { provider: string; model: string }, signal: AbortSignal): Promise<Map<string, ModelPicture>> {
    const found = new Map<string, ModelPicture>();
    if (page?.kind !== 'files' || told.provider !== asked.provider || told.model !== asked.model) return found;
    const now = await this.to(asked.provider, asked.model);
    if (now?.place !== told.place) return found;
    const { store, raw } = this.parts;
    for (const id of new Set(page.ids)) {
      signal.throwIfAborted();
      const from = store.db.query(`SELECT v.raw_id AS id FROM record_versions v JOIN records r ON r.id = v.record_id AND r.deleted = 0
        WHERE v.record_id = ? AND v.raw_id IN (SELECT id FROM raw_inputs) ORDER BY v.id DESC LIMIT 1`).get(id) as { id: string } | null;
      const input = from && raw.detail(from.id).input;
      if (!input?.mime.startsWith('image/')) continue;
      try {
        const { mime, data } = await readApart<SmallPicture>(Buffer.from(await Bun.file(raw.path(input.hash)).bytes()), `picture:${SIDE[told.place]}`, signal);
        found.set(id, { mime, data: Uint8Array.fromBase64(data) });
      } catch {
        // The model is told that it cannot see this one, and says so.
        signal.throwIfAborted();
      }
    }
    return found;
  }
}
