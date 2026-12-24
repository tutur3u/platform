import { existsSync } from 'node:fs';
import type { PageRef } from '../chat-page/types';
import { readApart } from '../data/text-extract';
import type { RawStore } from '../data/raw-store';
import type { SmallPicture } from '../data/small-picture';
import type { Store } from '../db/store';
import type { GenerationService } from '../generate/service';
import type { ModelPicture } from '../generate/types';
import type { PdfFacts } from '../data/pdf-facts';
import { LumenError } from '../errors';
import type { ModelCatalog } from '../model-catalog/service';
import { placeOf } from '../models/saved';
import { originalOf } from './attached';
import { mediaSeconds } from './media';
import { fitting, nativeKind, nativeOf, roomFor, type Size, tokensOf } from './native';
import type { PicturesTo, PicturesTold } from './types';

/** The longest side of the copy a model gets. Larger ones are made smaller by the providers too. A model here has less room. */
const SIDE = { cloud: 1_568, network: 1_120, device: 1_120 } as const;

/** Google names two types in its own way. */
const NAMES: Record<string, string> = { 'audio/mp4': 'audio/m4a', 'video/quicktime': 'video/mov' };
interface Whole { id: string; kind: Size['kind']; mime: string; data: Uint8Array }

interface Parts { store: Store; raw: Pick<RawStore, 'detail' | 'path'>; generation: Pick<GenerationService, 'describe' | 'sees'>; catalog: Pick<ModelCatalog, 'get'> }

/**
 * Pictures, and files a model takes as they are, that go to it with a question. They go only to the one the person was told about right above Send:
 * another model, or the same one somewhere else, gets the words as before and nothing else.
 */
export class QuestionPictures {
  constructor(private readonly parts: Parts) {}

  /** A model as the list knows it. A dated version of a model is that model. */
  listed(provider: string, model: string) {
    const { models } = this.parts.catalog.get();
    const named = (id: string) => models.find((item) => item.provider === provider && item.model === id);
    return named(model) ?? named(model.replace(/-(?:\d{8}|\d{4}-\d\d-\d\d)$/, ''));
  }

  /** Who would look at a picture. Undefined for a model that is not known to see: then nobody does. */
  async to(provider: string, model: string): Promise<PicturesTo | undefined> {
    const { store, generation } = this.parts;
    const known = generation.describe(provider);
    if (!known) return undefined;
    const listed = known.local ? undefined : this.listed(provider, model);
    const takes = nativeOf(provider, listed);
    const sees = known.local ? await generation.sees(provider, model) : listed?.capabilities.includes('vision');
    return sees ? { provider, model, place: placeOf(store, provider, model, known.local), ...(takes.length ? { takes } : {}) } : undefined;
  }

  /** Refuses a question when a record stands for another file than the one that was attached, when that one is gone, or when the page does not say which one it means. A record in the bin or outside the chat is left out and named elsewhere. */
  holds(page: PageRef | undefined, told: PicturesTold) {
    if (page?.kind !== 'files') return;
    const { store, raw } = this.parts;
    for (const id of page.ids) {
      const attached = Object.hasOwn(told.originals ?? {}, id) ? told.originals![id] : undefined;
      if (!store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id)) continue;
      const now = originalOf(store, id);
      if (!attached) {
        // The newest one would go without a word. A page from before an update does not name any.
        if (now && told.provider && (told.whole?.includes(id) || raw.detail(now).input.mime.startsWith('image/'))) throw new LumenError('file_unnamed', 409);
        continue;
      }
      if (now !== attached || told.provider && !existsSync(raw.path(raw.detail(attached).input.hash))) throw new LumenError('file_replaced', 409);
    }
  }

  /** Small copies of the pictures among a question's files, and the files that go as they are, by record. One that cannot be read is not in it. Nothing is written anywhere. */
  async load(page: PageRef | undefined, told: PicturesTold, asked: { provider: string; model: string }, signal: AbortSignal): Promise<Map<string, ModelPicture>> {
    const found = new Map<string, ModelPicture>();
    // It can have changed while the question waited.
    this.holds(page, told);
    if (page?.kind !== 'files' || told.provider !== asked.provider || told.model !== asked.model) return found;
    const now = await this.to(asked.provider, asked.model);
    if (!now || now.place !== told.place) return found;
    const { store, raw } = this.parts;
    const files: Whole[] = [];
    for (const id of new Set(page.ids)) {
      signal.throwIfAborted();
      this.holds(page, told);
      const from = store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id) ? originalOf(store, id) : undefined;
      const input = from ? raw.detail(from).input : undefined;
      const kind = input ? nativeKind(input.mime) : undefined;
      if (input && kind && told.whole?.includes(id) && now.takes?.includes(kind)) {
        try { files.push({ id, mime: input.mime, data: await Bun.file(raw.path(input.hash)).bytes(), kind }); } catch { /* It is gone, and the model is told so. */ }
      }
      if (!input?.mime.startsWith('image/')) continue;
      try {
        const { mime, data } = await readApart<SmallPicture>(Buffer.from(await Bun.file(raw.path(input.hash)).bytes()), `picture:${SIDE[now.place]}`, signal);
        found.set(id, { mime, data: Uint8Array.fromBase64(data) });
      } catch {
        // The model is told that it cannot see this one, and says so.
        signal.throwIfAborted();
      }
    }
    await this.whole(files, asked, found, signal);
    return found;
  }

  /** A file goes whole or not at all. Otherwise the model has its words, if there are any, and is told no more than that. */
  private async whole(files: readonly Whole[], { provider, model }: { provider: string; model: string }, found: Map<string, ModelPicture>, signal: AbortSignal) {
    const context = this.listed(provider, model)?.context ?? 0;
    const sizes = files.map(({ kind, mime, data }): Size => ({ kind, bytes: data.length, ...(kind === 'pdf' ? {} : { seconds: mediaSeconds(mime, data) }) }));
    const going = fitting(provider, sizes, context).flatMap((fits, at) => fits ? [{ ...files[at]!, tokens: tokensOf(sizes[at]!) }] : []);
    let left = going.reduce((room, { tokens }) => room - tokens, roomFor(context));
    for (const { id, kind, mime, data, tokens: known } of going) {
      if (kind !== 'pdf') { found.set(id, { mime: (NAMES[mime] ?? mime) as ModelPicture['mime'], data, tokens: known }); continue; }
      try {
        const { tokens, locked } = await readApart<PdfFacts>(Buffer.from(data), 'pdf-facts', signal);
        if (locked || tokens > left) continue;
        left -= tokens;
        found.set(id, { mime: 'application/pdf', data, tokens });
      } catch { signal.throwIfAborted(); }
    }
  }
}
