import { readFileSync } from 'node:fs';
import { HistoryStore } from '../data/history';
import { withVersionContext } from '../data/history-context';
import { type LensStore, recordScore, scoreFields } from '../data/lenses';
import type { MediaExtraction } from '../data/media';
import { NOTEBOOK } from '../data/code-types';
import { MAIL } from '../data/mail-notes';
import { DOCX, EPUB, ODP, ODS, ODT, PPTX, RTF, XLSX } from '../data/office-types';
import type { RawStore } from '../data/raw-store';
import { LATE, pictureReader, readerReady, REST, UNREADY } from '../data/picture-run';
import { RAW_MAX_TEXT, type RawInput } from '../data/raw-types';
import { extractDocument, readApart } from '../data/text-extract';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import type { Logger } from '../logs/logger';
import { fileTopics, foundIn, namesOf } from '../mind/file-topics';
import { seesRecord } from '../mind/picture-files';
import type { Sources } from '../mind/sources';
import { LIBRARY } from '../mind/types';
import { differs } from '../read-again/service';
import { asWritten } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import { originalOf } from './attached';
import type { OfficeFile } from './office-types';
import { readsIfAdded } from './still-reads';
import { type AddedOriginal, cleanName, type FileKind, type FileProblem, type Original, typeOfFile } from './types';

/** Reading the words in a picture must not hold up a question for longer. */
const PICTURE_MS = 30_000;
/** The second try, which nobody waits for. */
const AGAIN_MS = 240_000;
/** Turning speech into words takes longer. What is not done by then stays without text, and Explorer can do it later. */
const SPEECH_MS = 90_000;
/** A text this long may have been longer. Spaces at its ends and blanked keys make what is kept a little shorter. */
const COUNTED = RAW_MAX_TEXT * 0.9;
const REFUSED: Partial<Record<FileProblem, [code: string, status: number]>> = {
  'files.tooBig': ['data_size', 413], 'files.unknown': ['data_file_format', 415], 'files.old': ['data_file_old', 415], 'files.zip': ['data_file_format', 415],
};

/** Why the words of a picture are not there. Every time limit counts as one. */
const whyNot = (failure: unknown) => failure instanceof LumenError ? failure.code : (failure as Error)?.name === 'TimeoutError' ? LATE : 'data_media_extract_failed';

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
  return mime.startsWith('text/') || mime === 'application/json' || mime === NOTEBOOK ? 'text' : undefined;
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

interface Parts { store: Store; raw: RawStore; lenses: LensStore; media: Pick<MediaExtraction, 'process'>; sources: Pick<Sources, 'original' | 'library'>; logger: Pick<Logger, 'log'> }

/** Files that were put into a chat. Each becomes a record in Library, and its original stays with that record. */
export class ChatFiles {
  private readonly history: HistoryStore;
  private readonly lengths = new Map<string, number>();
  private readonly people: () => ReadonlySet<string>;
  private readonly stop = new AbortController();
  private catching: Promise<void> | undefined;
  private later: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly parts: Parts, private readonly pictureMs = PICTURE_MS, private readonly paused = false) {
    this.history = new HistoryStore(parts.store);
    this.people = namesOf(parts.store);
  }

  close() { this.stop.abort(); clearTimeout(this.later); }

  /** Saves one file. When it cannot be read or the person stops it, nothing of it stays. */
  async add(given: string, bytes: Buffer, locale: string, signal?: AbortSignal): Promise<AddedOriginal> {
    const name = cleanName(given);
    const type = typeOfFile(name, bytes);
    if (typeof type === 'string') { const [code, status] = REFUSED[type] ?? ['data_file_invalid', 400]; throw new LumenError(code, status); }
    const { raw, lenses } = this.parts;
    const media = type.kind === 'picture' || type.kind === 'audio' || type.kind === 'video';
    let { text, error } = media ? { text: '', error: null } : await this.words(bytes, type.mime, locale, this.pictureMs, signal);
    signal?.throwIfAborted();
    const lens = lenses.forCollection(LIBRARY);
    const put = () => raw.put({ collectionId: LIBRARY, kind: media ? 'media' : 'file', body: bytes, mime: type.mime, title: name, origin: '', lens, ...(text && { text }), ...(error ? { error } : !text && { error: media ? 'data_media_needs_setup' : 'data_empty_text' }) });
    this.parts.sources.library();
    const { input, duplicate } = put();
    try {
      const known = this.live(input.id);
      if (known) {
        // It was there without its words, for want of time or of something that reads them.
        if (readsIfAdded(input, raw.detail(input.id).text, Boolean(pictureReader()))) await this.again(input.id, locale, this.pictureMs, signal);
        return { ...this.added(known, true), ...(!media && differs(raw, input.id, text)) };
      }
      if (media) {
        // Only by a program on this computer. The file goes to nobody here.
        text = await this.parts.media.process(raw.path(input.hash), type.mime, name, { locale }, AbortSignal.any([AbortSignal.timeout(type.kind === 'picture' ? this.pictureMs : SPEECH_MS), ...(signal ? [signal] : [])]))
          .then((read) => redactStoredText(read).trim(), (failure) => { error = type.kind === 'picture' ? whyNot(failure) : failure instanceof LumenError ? failure.code : 'data_media_extract_failed'; return ''; });
        signal?.throwIfAborted();
        if (!text) error ??= 'data_no_words';
      }
      return this.parts.store.db.transaction(() => {
        // Another request can have saved or taken back the same file while the picture was read.
        const { input } = put();
        const known = this.live(input.id);
        if (known) return this.added(known, true);
        if (media) raw.extracted(input.id, text || null, error);
        if (!this.paused && error === LATE) setTimeout(() => void this.catchUp(), 0);
        if (error === UNREADY) this.tryLater();
        const { record, cut } = this.parts.sources.original(name, text, input.id, lens);
        this.finished(input, record.id);
        return this.added(record.id, false, cut);
      }).immediate();
    } catch (error) {
      if (!duplicate) raw.discard(input.id);
      throw error;
    }
  }

  /** The text of a document. One whose pages could not all be seen says so with LATE or UNREADY. */
  private async words(bytes: Buffer, mime: string, locale: string | undefined, ms: number, signal?: AbortSignal, see = true): Promise<{ text: string; error: string | null }> {
    try {
      const { text, late, unready } = await extractDocument(bytes, mime, signal, undefined, { locale, ms, see });
      return { text: redactStoredText(text).trim(), error: unready ? UNREADY : late ? LATE : null };
    } catch (error) {
      if (error instanceof LumenError && (error.code === LATE || error.code === UNREADY)) return { text: '', error: error.code };
      throw error;
    }
  }

  /** Reads once more, with more time, what a question could not wait for. One after another, and only one time. */
  catchUp(): Promise<void> {
    if (this.paused) return Promise.resolve();
    return this.catching ??= (async () => {
      const { signal } = this.stop;
      if (signal.aborted) return;
      const tried = new Set<string>();
      // Asked anew each time, because another file can be saved without its words meanwhile.
      const next = () => (this.parts.store.db.query('SELECT raw_id AS id FROM raw_extracts WHERE error IN (?, ?) ORDER BY recorded_at').all(LATE, UNREADY) as { id: string }[]).find(({ id }) => !tried.has(id))?.id;
      if (!next()) return;
      try { await readerReady(signal); } catch { return this.tryLater(); }
      for (let id = next(); id; id = next()) {
        tried.add(id);
        const error = await this.again(id, this.parts.store.getSetting('mind.locale') ?? 'en', AGAIN_MS, signal, true).catch((failure) => { if (!signal.aborted) this.giveUp(id, failure); });
        if (signal.aborted) return;
        if (error === UNREADY) return this.tryLater();
      }
    })().catch((failure) => {
      // When Lumen closed meanwhile, the next start looks again.
      if (!this.stop.signal.aborted) this.failed('Files of chats could not be read again', failure);
    }).finally(() => { this.catching = undefined; });
  }

  private failed(message: string, failure: unknown, id?: string) {
    this.parts.logger.log('error', 'import', 'chat_file_not_read', message, { id, error: failure instanceof LumenError ? failure.code : String(failure) });
  }

  /** Neither time nor the reader was missing, so another try would end the same way. One that is gone meanwhile needs nothing. */
  private giveUp(id: string, failure: unknown) {
    const { changes } = this.parts.store.db.query("UPDATE raw_extracts SET error = CASE WHEN coalesce(text, '') = '' THEN 'data_media_extract_failed' END WHERE raw_id = ?").run(id);
    if (changes) this.failed('A file of a chat could not be read again', failure, id);
  }

  /** The reader did not start. Once it had its rest, what waits is read. */
  private tryLater() {
    clearTimeout(this.later);
    if (!this.paused && !this.stop.signal.aborted) this.later = setTimeout(() => void this.catchUp(), REST.ms + 1_000);
  }

  /** Reads an original again and gives its record the words, unless the person changed what it says. */
  private async again(id: string, locale: string, ms: number, signal?: AbortSignal, last = false) {
    const { store, raw, media } = this.parts;
    const { input, text: before } = raw.detail(id);
    const picture = input.mime.startsWith('image/');
    const found = picture
      ? await media.process(raw.path(input.hash), input.mime, input.title, { locale }, AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]))
        .then((read) => ({ text: redactStoredText(read).trim(), error: null }), (failure) => ({ text: '', error: whyNot(failure) }))
      : await Bun.file(raw.path(input.hash)).arrayBuffer().then((bytes) => this.words(Buffer.from(bytes), input.mime, locale, ms, signal)).catch(() => ({ text: '', error: 'data_media_extract_failed' }));
    signal?.throwIfAborted();
    // What takes too long every time is not tried for ever. A text with pages that are missing says so itself.
    const error = last && found.error === LATE ? (found.text || before ? null : 'data_media_extract_failed') : found.error;
    store.db.transaction(() => {
      if (!store.db.query('SELECT 1 FROM raw_inputs WHERE id = ?').get(id)) return;
      raw.extracted(id, found.text || before, error);
      const record = this.live(id);
      if (!found.text || !record) return;
      const { data } = store.getRecord(record);
      const had = String(data.text ?? '');
      if (had !== (before ?? '').slice(0, LIMITS.longtext).trim()) return;
      const text = found.text.slice(0, LIMITS.longtext).trim();
      const topics = foundIn(data.topics, had, input.title, this.people()) ? { topics: fileTopics(text, input.title, this.people()).join(', ') } : {};
      withVersionContext(store.db, { actor: 'import', kind: 'process', rawId: id, lens: input.lens }, () => asWritten(() => store.updateRecord(record, { ...data, text, ...topics }, undefined, 'import')));
    }).immediate();
    return error;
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
    const { text } = media ? { text: '' } : await this.words(bytes, type.mime, undefined, this.pictureMs, signal, seesRecord(store, record));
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
    if ((text?.length ?? 0) < COUNTED || mime === 'text/html' || mime === NOTEBOOK || kindOf(mime) !== 'text') return {};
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
