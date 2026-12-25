import { readFileSync } from 'node:fs';
import { canHear, pictureReader } from '../data/media';
import { pageReader } from '../data/picture-words';
import type { RawStore } from '../data/raw-store';
import type { RawInput } from '../data/raw-types';
import type { Store, StoredRecord } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import { cloudProvider } from '../embeddings/cloud-models';
import type { GenerationService } from '../generate/service';
import type { Autopilot } from '../mind/autopilot';
import { LIBRARY } from '../mind/types';
import { placeOf } from '../models/saved';
import { changedSince, originalOf } from './attached';
import { mediaSeconds } from './media';
import { fitting, makersOf, nativeKind, nativeOf, type Size, sizeNamed } from './native';
import type { QuestionPictures } from './pictures';
import { readsIfAdded, waits } from './still-reads';
import type { Goes, Native, Part, Receiver, Use } from './types';

interface Parts {
  store: Store; raw: Pick<RawStore, 'detail' | 'path'>;
  generation: Pick<GenerationService, 'describe' | 'isReady'>;
  embeddings: Pick<EmbeddingService, 'readers'>;
  mind: Pick<Autopilot, 'readers'>;
  pictures: Pick<QuestionPictures, 'to' | 'listed'>;
  /** Whether LM Studio is linked with another computer now. */
  linked?: () => Promise<boolean>;
  /** Whether a program on this computer can read the words in a picture. */
  reads?: () => boolean;
  /** Whether it also reads the pages of a scanned PDF. */
  sees?: () => boolean;
  /** Whether one can turn speech into words. */
  hears?: () => boolean;
}

/** What a file name, its place and its date leave out: everything else in a record can say what is in the file. */
const PLAIN = new Set(['title', 'path', 'modified']);
const says = ({ data }: StoredRecord) => Object.entries(data).some(([key, value]) => !PLAIN.has(key) && value !== null && value !== undefined && value !== false && String(value).trim() !== '');

/**
 * Who gets a file that goes with a question, and what of it. A saved file is a record like any other, so besides the model
 * that answers, the index for search reads it, the one being built beside it too, and the model that reads in the background.
 */
export class FileGoes {
  private readonly seconds = new Map<string, number>();

  constructor(private readonly parts: Parts) {}

  /** `files` names each as `record:<id>`, `picture:<hash of its bytes>`, `pdf:<its size>`, `audio:<its size>:<seconds>`, the same with
   * `video`, or `document`. `asked`: for each, when the question it comes from was asked, or nothing. */
  async of(answer: { provider: string; model: string } | null, names: readonly string[], asked: readonly (number | undefined)[] = []): Promise<Goes> {
    const reads = (this.parts.reads ?? (() => Boolean(pictureReader())))();
    const read = names.map((file, at) => {
      const [record, time] = [/^record:(.+)$/s.exec(file)?.[1], asked[at]];
      return { ...this.file(file, reads), ...(record && time !== undefined && changedSince(this.parts.store, record, time) ? { changed: true as const } : {}) };
    });
    const whole = read.flatMap(({ size }) => size ?? []);
    const pictures = answer && read.some(({ picture, size }) => picture || size) ? await this.parts.pictures.to(answer.provider, answer.model) : undefined;
    const takes = (kind: Native) => Boolean(pictures?.takes?.includes(kind));
    const fits = answer ? fitting(answer.provider, whole.filter(({ kind }) => takes(kind)), this.parts.pictures.listed(answer.provider, answer.model)?.context ?? 0) : [];
    const files = read.map(({ size, ...file }) => size ? { ...file, native: { kind: size.kind, goes: takes(size.kind) && (fits.shift() ?? false) } } : file);
    const missing = [...new Set(whole.map(({ kind }) => kind))].filter((kind) => !takes(kind));
    const other = answer && missing.length ? await this.other(missing) : undefined;
    const originals = Object.fromEntries(names.flatMap((name) => {
      const record = /^record:(.+)$/s.exec(name)?.[1];
      const original = record && originalOf(this.parts.store, record);
      return original ? [[record, original]] : [];
    }));
    return { receivers: await this.receivers(answer), files, reads, ...((this.parts.sees ?? pageReader)() && { scans: true }), ...(pictures && { pictures }), ...(Object.keys(originals).length ? { originals } : {}), ...(other && { other }) };
  }

  /** The first maker with a saved key whose usual model takes all of these. */
  private async other(kinds: readonly Native[]) {
    const { generation, pictures } = this.parts;
    for (const maker of makersOf) {
      const model = pictures.listed(maker, generation.describe(maker)?.defaultModel ?? '');
      const takes = nativeOf(maker, model);
      if (model && kinds.every((kind) => takes.includes(kind)) && await generation.isReady(maker)) return model.name;
    }
    return undefined;
  }

  private async receivers(answer: { provider: string; model: string } | null) {
    const { store, generation, embeddings, mind } = this.parts;
    const uses: [Use, { provider: string; model: string }][] = [...(answer ? [['answer', answer] as [Use, typeof answer]] : []),
      ...embeddings.readers().map((one): [Use, typeof one] => ['search', one]), ...mind.readers().map((one): [Use, typeof one] => ['reading', one])];
    const linked = uses.some(([, { provider }]) => provider === 'lmstudio') && await this.parts.linked?.();
    const found = new Map<string, Receiver>();
    for (const [use, { provider, model }] of uses) {
      const known = generation.describe(provider);
      // One that is not known here is never called local.
      const own = placeOf(store, provider, model, known?.local ?? provider === 'builtin');
      const place = own === 'device' && provider === 'lmstudio' && linked ? 'linked' : own;
      if (place === 'device') continue;
      const label = known?.label ?? cloudProvider(provider)?.label ?? provider;
      const receiver = found.get(`${label}\n${place}`) ?? { label, place, uses: [] };
      if (!receiver.uses.includes(use)) receiver.uses.push(use);
      found.set(`${label}\n${place}`, receiver);
    }
    return [...found.values()];
  }

  /** Of a stored file that some models take as it is. How long it lasts is read from it once. */
  private size({ hash, mime, bytes }: RawInput): Size | undefined {
    const kind = nativeKind(mime);
    if (!kind || kind === 'pdf') return kind && { kind, bytes };
    let seconds = this.seconds.get(hash);
    if (seconds === undefined) {
      try { seconds = mediaSeconds(mime, readFileSync(this.parts.raw.path(hash))); } catch { return { kind, bytes, seconds: 0 }; }
      this.seconds.set(hash, seconds);
    }
    return { kind, bytes, seconds };
  }

  private file(file: string, reads: boolean): Pick<Goes['files'][number], 'picture' | 'part'> & { size?: Size } {
    const { store, raw } = this.parts;
    if (file.startsWith('record:')) {
      const id = file.slice(7);
      const kept = store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id) ? store.getRecord(id) : undefined;
      const from = originalOf(store, id);
      const input = from ? raw.detail(from).input : undefined;
      const picture = Boolean(input?.mime.startsWith('image/'));
      const size = kept && input ? this.size(input) : undefined;
      return { ...(size && { size }), picture, part: !kept ? 'name' : input && waits(input) ? 'text' : !says(kept) ? 'name' : picture ? 'saved' : 'text' };
    }
    const size = sizeNamed(file);
    if (size) return { picture: false, part: size.kind === 'pdf' || (this.parts.hears ?? canHear)() ? 'text' : 'name', size };
    if (!file.startsWith('picture:')) return { picture: false, part: 'text' };
    // The same picture is not saved twice: the question reads the record that is there, with whatever was written into it. One that stands for another file by now is not it.
    const kept = (store.db.query(`SELECT DISTINCT r.id, i.id AS raw FROM records r JOIN record_versions v ON v.record_id = r.id JOIN raw_inputs i ON i.id = v.raw_id
      WHERE r.collection_id = ? AND r.deleted = 0 AND i.hash = ?`).all(LIBRARY, file.slice(8)) as { id: string; raw: string }[]).filter(({ id, raw }) => originalOf(store, id) === raw);
    const read = !kept.length ? reads : kept.some((one) => { const { input, text } = raw.detail(one.raw); return readsIfAdded(input, text, reads); });
    const part: Part = read ? 'text' : kept.some(({ id }) => says(store.getRecord(id))) ? 'saved' : 'name';
    return { picture: true, part };
  }
}
