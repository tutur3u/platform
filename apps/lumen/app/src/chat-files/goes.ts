import type { RawStore } from '../data/raw-store';
import type { Store, StoredRecord } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import { cloudProvider } from '../embeddings/cloud-models';
import type { GenerationService } from '../generate/service';
import type { Autopilot } from '../mind/autopilot';
import { LIBRARY } from '../mind/types';
import { placeOf } from '../models/saved';
import type { QuestionPictures } from './pictures';
import type { Goes, Part, Receiver, Use } from './types';

interface Parts {
  store: Store; raw: Pick<RawStore, 'detail'>;
  generation: Pick<GenerationService, 'describe'>;
  embeddings: Pick<EmbeddingService, 'readers'>;
  mind: Pick<Autopilot, 'readers'>;
  pictures: Pick<QuestionPictures, 'to'>;
  /** Whether a program on this computer can read the words in a picture. */
  reads?: () => boolean;
}

/** What a file name, its place and its date leave out: everything else in a record can say what is in the file. */
const PLAIN = new Set(['title', 'path', 'modified']);
const says = ({ data }: StoredRecord) => Object.entries(data).some(([key, value]) => !PLAIN.has(key) && value !== null && value !== undefined && value !== false && String(value).trim() !== '');

/**
 * Who gets a file that goes with a question, and what of it. A saved file is a record like any other, so besides the model
 * that answers, the index for search reads it, the one being built beside it too, and the model that reads in the background.
 */
export class FileGoes {
  constructor(private readonly parts: Parts) {}

  /** `files` names each as `record:<id>`, `picture:<hash of its bytes>`, or `document`. */
  async of(answer: { provider: string; model: string } | null, names: readonly string[]): Promise<Goes> {
    const reads = (this.parts.reads ?? (() => Boolean(Bun.which('tesseract'))))();
    const files = names.map((file) => this.file(file, reads));
    const pictures = answer && files.some(({ picture }) => picture) ? await this.parts.pictures.to(answer.provider, answer.model) : undefined;
    return { receivers: this.receivers(answer), files, reads, ...(pictures && { pictures }) };
  }

  private receivers(answer: { provider: string; model: string } | null) {
    const { store, generation, embeddings, mind } = this.parts;
    const found = new Map<string, Receiver>();
    const add = (use: Use, provider: string, model: string) => {
      const known = generation.describe(provider);
      // One that is not known here is never called local.
      const place = placeOf(store, provider, model, known?.local ?? provider === 'builtin');
      if (place === 'device') return;
      const label = known?.label ?? cloudProvider(provider)?.label ?? provider;
      const receiver = found.get(`${label}\n${place}`) ?? { label, place, uses: [] };
      if (!receiver.uses.includes(use)) receiver.uses.push(use);
      found.set(`${label}\n${place}`, receiver);
    };
    if (answer) add('answer', answer.provider, answer.model);
    for (const { provider, model } of embeddings.readers()) add('search', provider, model);
    for (const { provider, model } of mind.readers()) add('reading', provider, model);
    return [...found.values()];
  }

  private file(file: string, reads: boolean): Goes['files'][number] {
    const { store, raw } = this.parts;
    if (file.startsWith('record:')) {
      const id = file.slice(7);
      const kept = store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(id) ? store.getRecord(id) : undefined;
      const from = store.db.query('SELECT raw_id AS id FROM record_versions WHERE record_id = ? AND raw_id IN (SELECT id FROM raw_inputs) ORDER BY id DESC LIMIT 1').get(id) as { id: string } | null;
      const picture = Boolean(from && raw.detail(from.id).input.mime.startsWith('image/'));
      return { picture, part: !kept || !says(kept) ? 'name' : picture ? 'saved' : 'text' };
    }
    if (!file.startsWith('picture:')) return { picture: false, part: 'text' };
    // The same picture is not saved twice: the question reads the record that is there, with whatever was written into it.
    const kept = store.db.query(`SELECT DISTINCT r.id FROM records r JOIN record_versions v ON v.record_id = r.id JOIN raw_inputs i ON i.id = v.raw_id
      WHERE r.collection_id = ? AND r.deleted = 0 AND i.hash = ?`).all(LIBRARY, file.slice(8)) as { id: string }[];
    const part: Part = kept.some(({ id }) => says(store.getRecord(id))) ? 'saved' : !kept.length && reads ? 'text' : 'name';
    return { picture: true, part };
  }
}
