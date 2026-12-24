import { readFileSync } from 'node:fs';
import { HistoryStore } from '../data/history';
import { withVersionContext } from '../data/history-context';
import { type LensStore, recordScore, scoreFields } from '../data/lenses';
import type { MediaExtraction } from '../data/media';
import { MAIL } from '../data/mail-notes';
import { DOCX, EPUB, ODP, ODS, ODT, PPTX, RTF, XLSX } from '../data/office-types';
import type { RawStore } from '../data/raw-store';
import { RAW_MAX_TEXT, type RawInput } from '../data/raw-types';
import { extractDocument, readApart } from '../data/text-extract';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import type { Sources } from '../mind/sources';
import { LIBRARY } from '../mind/types';
import { differs } from '../read-again/service';
import { redactStoredText } from '../secrets/redact';
import { originalOf } from './attached';
import type { OfficeFile } from './office-types';
import { type AddedOriginal, cleanName, type FileKind, type FileProblem, type Original, typeOfFile } from './types';

/** Reading the words in a picture must not hold up a question for longer. */
const PICTURE_MS = 30_000;
/** Turning speech into words takes longer. What is not done by then stays without text, and Explorer can do it later. */
const SPEECH_MS = 90_000;
/** A text this long may have been longer. Spaces at its ends and blanked keys make what is kept a little shorter. */
const COUNTED = RAW_MAX_TEXT * 0.9;
const REFUSED: Partial<Record<FileProblem, [code: string, status: number]>> = {
  'files.tooBig': ['data_size', 413], 'files.unknown': ['data_file_format', 415], 'files.old': ['data_file_old', 415], 'files.zip': ['data_file_format', 415],
};

/** How a file is shown, by what it was saved as. The page looks at its first bytes again before it draws anything. */
function kindOf(mime: string): FileKind | undefined {
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) return 'picture';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime === DOCX || mime === ODT || mime === RTF || mime === EPUB) return 'word';
  if (mime === XLSX || mime === ODS) return 'sheet';
  if (mime === PPTX || mime === ODP) return 'slides';
  if (mime === MAIL) return 'mail';
  return mime.startsWith('text/') || mime === 'application/json' ? 'text' : undefined;
}

/** Read in a process of its own, as when the file was saved. */
async function viewed(bytes: Buffer, mime: string, signal?: AbortSignal): Promise<OfficeFile> {
  if (mime === DOCX) return readApart<OfficeFile>(bytes, 'view:word', signal);
  if (mime === XLSX) return readApart<OfficeFile>(bytes, 'table:xlsx', signal);
  const kind = kindOf(mime);
  if (kind !== 'mail' && kind !== 'word' && kind !== 'sheet' && kind !== 'slides') throw new LumenError('data_file_format', 415);
  // The same words that are kept once it is saved.
  return { kind: kind === 'mail' ? kind : 'words', text: redactStoredText((await extractDocument(bytes, mime, signal)).text).trim() };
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
    const { raw, lenses } = this.parts;
    const media = type.kind === 'picture' || type.kind === 'audio' || type.kind === 'video';
    let text = media ? '' : redactStoredText((await extractDocument(bytes, type.mime, signal)).text).trim();
    signal?.throwIfAborted();
    const lens = lenses.forCollection(LIBRARY);
    const put = () => raw.put({ collectionId: LIBRARY, kind: media ? 'media' : 'file', body: bytes, mime: type.mime, title: name, origin: '', lens, ...(text ? { text } : { error: media ? 'data_media_needs_setup' : 'data_empty_text' }) });
    this.parts.sources.library();
    const { input, duplicate } = put();
    try {
      const known = this.live(input.id);
      if (known) return { ...this.added(known, true), ...(!media && differs(raw, input.id, text)) };
      let error: string | null = null;
      if (media) {
        // Only by a program on this computer. The file goes to nobody here.
        text = await this.parts.media.process(raw.path(input.hash), type.mime, name, { locale }, AbortSignal.any([AbortSignal.timeout(type.kind === 'picture' ? this.pictureMs : SPEECH_MS), ...(signal ? [signal] : [])]))
          .then((read) => redactStoredText(read).trim(), (failure) => { error = failure instanceof LumenError ? failure.code : 'data_media_extract_failed'; return ''; });
        signal?.throwIfAborted();
        if (!text) error ??= 'data_empty_text';
      }
      return this.parts.store.db.transaction(() => {
        // Another request can have saved or taken back the same file while the picture was read.
        const { input } = put();
        const known = this.live(input.id);
        if (known) return this.added(known, true);
        if (media) raw.extracted(input.id, text || null, error);
        const { record, cut } = this.parts.sources.original(name, text, input.id, lens);
        this.finished(input, record.id);
        return this.added(record.id, false, cut);
      }).immediate();
    } catch (error) {
      if (!duplicate) raw.discard(input.id);
      throw error;
    }
  }

  /** Gives a record that was made from a file its original. What the record says stays as it is. */
  async keep(record: string, given: string, bytes: Buffer, signal?: AbortSignal): Promise<Original> {
    const { store, raw, lenses } = this.parts;
    if (store.getRecord(record).collectionId !== LIBRARY) throw new LumenError('not_found', 404);
    const there = this.original(record);
    if (there) return there;
    const name = cleanName(given);
    const type = typeOfFile(name, bytes);
    if (typeof type === 'string') { const [code, status] = REFUSED[type] ?? ['data_file_invalid', 400]; throw new LumenError(code, status); }
    const media = ['picture', 'audio', 'video'].includes(type.kind);
    const text = media ? '' : redactStoredText((await extractDocument(bytes, type.mime, signal)).text).trim();
    signal?.throwIfAborted();
    const lens = lenses.forCollection(LIBRARY);
    const { input, duplicate } = raw.put({ collectionId: LIBRARY, kind: media ? 'media' : 'file', body: bytes, mime: type.mime, title: name, origin: '', lens, ...(text ? { text } : { error: media ? 'data_media_needs_setup' : 'data_empty_text' }) });
    try {
      return store.db.transaction(() => {
        // It can have been deleted, or got its original from another window, while this one was read.
        store.getRecord(record);
        const now = this.original(record);
        if (now) return now;
        // A version with the same words, which only says where they come from.
        withVersionContext(store.db, { actor: 'import', kind: 'process', rawId: input.id, lens }, () => store.db.query('UPDATE records SET data = data WHERE id = ?').run(record));
        this.finished(input, record);
        return this.original(record)!;
      }).immediate();
    } finally {
      // Only when nothing uses it.
      if (!duplicate) raw.discard(input.id);
    }
  }

  /** What a preview draws of an original. One that was too heavy to read is not tried again. */
  async view(id: string, signal?: AbortSignal): Promise<OfficeFile> {
    const input = this.parts.raw.get(id);
    if (input.error === 'data_file_heavy') throw new LumenError('data_file_heavy');
    return viewed(Buffer.from(await Bun.file(this.parts.raw.path(input.hash)).arrayBuffer()), input.mime, signal);
  }

  /** The same for a file that is not saved. Nothing of it is kept. */
  look(name: string, bytes: Buffer, signal?: AbortSignal): Promise<OfficeFile> {
    const type = typeOfFile(cleanName(name), bytes);
    return viewed(bytes, typeof type === 'string' ? '' : type.mime, signal);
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

  /** The record in Library that was made from this original and is still there. One that stands for a newer file by now is not it: that would go in place of this one. */
  private live(rawId: string) {
    return (this.parts.store.db.query(`SELECT r.id FROM records r WHERE r.collection_id = ? AND r.deleted = 0
      AND EXISTS (SELECT 1 FROM record_versions v WHERE v.record_id = r.id AND v.raw_id = ?) ORDER BY r.created_at`).all(LIBRARY, rawId) as { id: string }[]).find(({ id }) => originalOf(this.parts.store, id) === rawId)?.id;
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
