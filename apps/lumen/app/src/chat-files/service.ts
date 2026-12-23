import { readFileSync } from 'node:fs';
import { HistoryStore } from '../data/history';
import { type LensStore, recordScore, scoreFields } from '../data/lenses';
import type { MediaExtraction } from '../data/media';
import { DOCX, PPTX, XLSX } from '../data/office-types';
import type { RawStore } from '../data/raw-store';
import { RAW_MAX_TEXT, type RawInput } from '../data/raw-types';
import { extractDocument } from '../data/text-extract';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import type { Sources } from '../mind/sources';
import { LIBRARY } from '../mind/types';
import { redactStoredText } from '../secrets/redact';
import { type AddedOriginal, cleanName, type FileKind, type FileProblem, type Original, typeOfFile } from './types';

/** Reading the words in a picture must not hold up a question for longer. */
const PICTURE_MS = 30_000;
/** A text this long may have been longer. Spaces at its ends and blanked keys make what is kept a little shorter. */
const COUNTED = RAW_MAX_TEXT * 0.9;
const REFUSED: Partial<Record<FileProblem, [code: string, status: number]>> = {
  'files.tooBig': ['data_size', 413], 'files.unknown': ['data_file_format', 415], 'files.old': ['data_file_old', 415], 'files.zip': ['data_file_format', 415],
};

/** How a file is shown, by what it was saved as. The page looks at its first bytes again before it draws anything. */
function kindOf(mime: string): FileKind | undefined {
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) return 'picture';
  if (mime === 'application/pdf') return 'pdf';
  if (mime === DOCX) return 'word';
  if (mime === XLSX) return 'sheet';
  if (mime === PPTX) return 'slides';
  return mime.startsWith('text/') || mime === 'application/json' ? 'text' : undefined;
}

interface Parts { store: Store; raw: RawStore; lenses: LensStore; media: Pick<MediaExtraction, 'process'>; sources: Pick<Sources, 'original' | 'library'> }

/** Files that were put into a chat. Each becomes a record in Library, and its original stays with that record. */
export class ChatFiles {
  private readonly history: HistoryStore;
  private readonly lengths = new Map<string, number>();

  constructor(private readonly parts: Parts, private readonly pictureMs = PICTURE_MS) {
    this.history = new HistoryStore(parts.store);
  }

  /** Saves one file. When it cannot be read or the person stops it, nothing of it stays. */
  async add(given: string, bytes: Buffer, locale: string, signal?: AbortSignal): Promise<AddedOriginal> {
    const name = cleanName(given);
    const type = typeOfFile(name, bytes);
    if (typeof type === 'string') { const [code, status] = REFUSED[type] ?? ['data_file_invalid', 400]; throw new LumenError(code, status); }
    const { raw, lenses, media } = this.parts;
    const picture = type.kind === 'picture';
    let text = picture ? '' : redactStoredText((await extractDocument(bytes, type.mime, signal)).text).trim();
    signal?.throwIfAborted();
    const lens = lenses.forCollection(LIBRARY);
    const put = () => raw.put({ collectionId: LIBRARY, kind: picture ? 'media' : 'file', body: bytes, mime: type.mime, title: name, origin: '', lens, ...(text ? { text } : { error: picture ? 'data_media_needs_setup' : 'data_empty_text' }) });
    this.parts.sources.library();
    const { input, duplicate } = put();
    try {
      const known = this.live(input.id);
      if (known) return this.added(known, true);
      let error: string | null = null;
      if (picture) {
        // Only by a program on this computer. A picture goes to nobody here.
        text = await media.process(raw.path(input.hash), type.mime, name, { locale }, AbortSignal.any([AbortSignal.timeout(this.pictureMs), ...(signal ? [signal] : [])]))
          .then((read) => redactStoredText(read).trim(), (failure) => { error = failure instanceof LumenError ? failure.code : 'data_media_extract_failed'; return ''; });
        signal?.throwIfAborted();
        if (!text) error ??= 'data_empty_text';
      }
      return this.parts.store.db.transaction(() => {
        // Another request can have saved or taken back the same file while the picture was read.
        const { input } = put();
        const known = this.live(input.id);
        if (known) return this.added(known, true);
        if (picture) raw.extracted(input.id, text || null, error);
        const { record, cut } = this.parts.sources.original(name, text, input.id, lens);
        this.finished(input, record.id);
        return this.added(record.id, false, cut);
      }).immediate();
    } catch (error) {
      if (!duplicate) raw.discard(input.id);
      throw error;
    }
  }

  /** The original a record was made from. Null when it has none, or when it is gone. */
  original(record: string): Original | null {
    const { store, raw } = this.parts;
    const { data, collectionId } = store.getRecord(record);
    const row = store.db.query('SELECT raw_id AS id FROM record_versions WHERE record_id = ? AND raw_id IS NOT NULL ORDER BY id DESC LIMIT 1').get(record) as { id: string } | null;
    if (!row || !store.db.query('SELECT 1 FROM raw_inputs WHERE id = ?').get(row.id)) return null;
    const { input, text } = raw.detail(row.id);
    const first = store.getCollection(collectionId).fields[0];
    return {
      id: input.id, record, title: String((first && data[first.key]) || input.title), name: input.title, collectionId, bytes: input.bytes, mime: input.mime, text: Boolean(text?.trim()), ...this.whole(input, text),
      ...(input.error === 'data_file_heavy' ? {} : { kind: kindOf(input.mime) }),
    };
  }

  /** Of a text that is longer than what is kept of it, how long it really is. The original is whole, so it is counted there, once. */
  private whole({ hash, mime }: RawInput, text: string | null) {
    if ((text?.length ?? 0) < COUNTED || mime === 'text/html' || kindOf(mime) !== 'text') return {};
    let chars = this.lengths.get(hash);
    if (chars === undefined) {
      try { chars = readFileSync(this.parts.raw.path(hash), 'utf8').trim().length; } catch { return {}; }
      this.lengths.set(hash, chars);
    }
    return { chars };
  }

  private added(record: string, existed: boolean, cut?: boolean): AddedOriginal {
    const original = this.original(record)!;
    return { original, existed, cut: cut ?? (this.parts.raw.detail(original.id).text?.trim().length ?? 0) > LIMITS.longtext };
  }

  /** The record in Library that was made from this original and is still there. */
  private live(rawId: string) {
    return (this.parts.store.db.query(`SELECT r.id FROM records r WHERE r.collection_id = ? AND r.deleted = 0
      AND EXISTS (SELECT 1 FROM record_versions v WHERE v.record_id = r.id AND v.raw_id = ?) ORDER BY r.created_at LIMIT 1`).get(LIBRARY, rawId) as { id: string } | null)?.id;
  }

  /** Explorer lists it as used, not as one that still waits for somebody. */
  private finished(input: RawInput, record: string) {
    const { store, raw } = this.parts;
    const { data } = store.getRecord(record);
    const fields = scoreFields(store.getCollection(LIBRARY).fields, data, input.lens);
    const { id } = raw.propose({ rawId: input.id, recordId: null, data, fields, lens: input.lens, score: recordScore(fields), model: null, baseVersion: this.history.latest(record)?.id ?? null });
    raw.finish(id, 'accepted', record);
  }

}
