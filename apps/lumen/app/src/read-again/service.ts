import { createHash } from 'node:crypto';
import { extname, join } from 'node:path';
import { waits } from '../chat-files/still-reads';
import { HistoryStore } from '../data/history';
import { MAIL } from '../data/mail-notes';
import { DOCX, XLSX } from '../data/office-types';
import { prepareReader } from '../data/picture-run';
import { LATE, pageReader, readHere, UNREADY } from '../data/picture-words';
import type { RawStore } from '../data/raw-store';
import { extractDocument } from '../data/text-extract';
import type { Store } from '../db/store';
import { LIMITS, type RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import { fileTopics, foundIn, namesOf } from '../mind/file-topics';
import { type FoundFile, listZip, walkFolder } from '../mind/files';
import { cloud, ONLY_CLOUD } from '../mind/in-cloud';
import { readsPictures, seesRecord } from '../mind/picture-files';
import { cutOf } from '../mind/read-share';
import { Allowed } from '../mind/secret-files';
import { LIBRARY } from '../mind/types';
import { asWritten, replaced } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import { AGAIN_AT_ONCE, type AgainDone, type AgainFile, type AgainState, type AgainUndo } from './types';

/**
 * Goes up in the same commit in which Lumen starts to read another text out of the same Word file, Excel file or email.
 * Only then "Read again" finds the files that were read before. `test/mail-reader.test.ts` fails when that is forgotten for emails.
 */
export const READER = 4;
const SINCE = 'files.reader';
/**
 * The same for PDFs. It has a number of its own, because without it every PDF with scanned pages would be offered once more,
 * also those whose pages were read.
 */
export const PDF_READER = 3;
/** Since when, for PDFs, whose scanned pages an older version could not read. Then 0, once there is none left whose pages were not read. */
const SCANS_SINCE = 'files.reader.scans';
const PDF = 'application/pdf';
const TYPES: Record<string, { mime: string; kind: AgainFile['kind'] }> = {
  '.docx': { mime: DOCX, kind: 'word' }, '.xlsx': { mime: XLSX, kind: 'sheet' }, '.eml': { mime: MAIL, kind: 'mail' }, '.pdf': { mime: PDF, kind: 'pdf' },
};
const KIND_OF = new Map(Object.values(TYPES).map(({ mime, kind }) => [mime, kind]));
/** What one PDF may take, so that a request says something before it is given up. */
const PDF_MS = 120_000;
/** After this long a step ends, and the next one goes on. */
const STEP_MS = 20_000;

/** How older versions wrote a date of an Excel file: "Thu Dec 24 2026 01:30:00 GMT+0700". */
const SHIFTED = /\b(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) [A-Z][a-z]{2} \d\d \d{4} \d\d:\d\d:\d\d GMT[+-]\d{4}/;

const PAUSED = 'again_paused';
const isPause = (error: unknown) => error instanceof LumenError && error.code === PAUSED;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** As much of a text as a record holds. */
const start = (text: string) => text.slice(0, LIMITS.longtext).trim();
/** Earlier versions remembered the space at the end of a cut text, which the record never had. */
const same = (text: string, remembered: string | null) => ['', ' ', '\n', '\n\n'].some((end) => hash(text + end) === remembered);

/** Whether a part of the old text is in no history once the new one is there, or nothing of the record changes that could be undone. */
const lasting = (kept: string, text: string) => start(kept) === start(text) || (kept.length > LIMITS.longtext && kept.slice(LIMITS.longtext) !== text.slice(LIMITS.longtext));

/** Whether a file that is added once more has another text now than the one Lumen kept, and whether that could be undone. */
export function differs(raw: Pick<RawStore, 'detail'>, id: string, text: string): { older?: true; final?: true } {
  const { input, text: stored } = raw.detail(id);
  const kept = (stored ?? '').trim();
  if (!text || kept === text || !KIND_OF.has(input.mime)) return {};
  // Of a PDF only pages that were never read count. One that waits for its reader is read again by itself.
  if (input.mime === PDF && (!readHere(text) || readHere(kept) || waits(input))) return {};
  return { older: true, ...(lasting(kept, text) && { final: true }) };
}

/** A file of a source that was read before a moment, which is another one for PDFs. Lumen keeps no original of a PDF that was added by itself. */
const IS_PDF = "lower(f.path) LIKE '%.pdf'";
const OLDER = `f.state = 'done' AND (f.updated_at < ?1 AND (lower(f.path) LIKE '%.docx' OR lower(f.path) LIKE '%.xlsx' OR lower(f.path) LIKE '%.eml') OR f.updated_at < ?2 AND ${IS_PDF} AND s.kind != 'upload')`;

interface Candidate extends AgainFile { mime: string; source?: { id: string; kind: string; path: string; file: string }; blob?: string }
interface Row { source: string; kind: string; root: string; path: string; record: string }
type Compared = 'same' | 'differ' | 'edited' | 'gone';

/**
 * Files whose text an older version of Lumen read, and that would give another text now. Looking only compares. A new text
 * is written when the person asks for it, only over the text that came from the file, and with the old one in the history.
 */
export class ReadAgain {
  private readonly history: HistoryStore;
  private readonly closed = new AbortController();
  /** Files read from this moment on were read by this version. */
  private readonly since: number;
  /** The same for PDFs. 0 when nothing on this computer reads scanned pages, or when none is left. */
  private scans = 0;
  private found: Record<'differ' | 'edited' | 'away', AgainFile[]> = { differ: [], edited: [], away: [] };
  private look?: Promise<void>;
  /** The paused sources at the last look. When one goes on, or stops, Lumen looks again. */
  private looked?: string;
  private busy = false;
  /** A file was passed over because its source was paused just then, even if that goes on again by now. */
  private passed = false;
  private readonly people: () => ReadonlySet<string>;

  /** `on`: whether Autopilot runs. While it is paused no file is opened, also none that the person asks for. */
  constructor(private readonly store: Store, private readonly raw: RawStore, private readonly on: () => boolean = () => true, now: () => number = Date.now, private readonly most: number = AGAIN_AT_ONCE) {
    this.history = new HistoryStore(store);
    this.people = namesOf(store);
    const [version, since] = (store.getSetting(SINCE) ?? '').split(' ').map(Number);
    if (version === READER && Number.isSafeInteger(since)) this.since = since!;
    else store.setSetting(SINCE, `${READER} ${this.since = now()}`);
    if (!pageReader()) return;
    const [scans, from] = (store.getSetting(SCANS_SINCE) ?? '').split(' ').map(Number);
    if (scans === PDF_READER && Number.isSafeInteger(from)) this.scans = from!;
    else store.setSetting(SCANS_SINCE, `${PDF_READER} ${this.scans = now()}`);
  }

  close() { this.closed.abort(); }

  /** What is known so far. The first call since Lumen started begins to compare. */
  state(): AgainState {
    const paused = this.paused();
    if (this.on() && this.looked !== paused.sources && !this.look && !this.busy && !this.closed.signal.aborted) {
      this.found = { differ: [], edited: [], away: [] };
      this.passed = false;
      // One that a pause cut short begins anew once it goes on.
      this.look = this.compareAll().then(() => false, isPause).then((cut) => { this.look = undefined; this.looked = cut || this.passed ? undefined : paused.sources; });
    }
    // Between the look and now a record can have been deleted or changed.
    const live = (list: AgainFile[]) => {
      const files = list.filter((file) => this.store.db.query('SELECT 1 FROM records WHERE id = ? AND deleted = 0').get(file.record.id));
      return { n: files.length, files: files.slice(0, 100), final: files.filter((file) => file.final).length };
    };
    const [{ final, ...differ }, { final: _, ...edited }, { final: __, ...away }] = [live(this.found.differ), live(this.found.edited), live(this.found.away)];
    return { looking: Boolean(this.look), differ, edited, away, final, paused: paused.files };
  }

  /** For tests: until everything was compared. */
  async settled() { this.state(); await this.look; return this.state(); }

  /** Reads some of the files again that differ, or the ones named, one after the other. A file that fails keeps the text it has. */
  async run(ids?: readonly string[]): Promise<AgainDone> {
    if (this.busy) throw new LumenError('again_busy', 409);
    if (!this.on()) throw new LumenError(PAUSED, 409);
    this.busy = true;
    const [undo, left]: [AgainUndo[], AgainDone['left']] = [[], []];
    let read = 0;
    let waiting: AgainFile[] = [];
    try {
      const stop = this.closed.signal;
      const chosen = new Set((ids ?? this.found.differ.map(({ id }) => id)).slice(0, this.most));
      // One that the person named was found to differ just now, whenever it was read.
      const files = this.candidates(ids && pageReader() ? Number.MAX_SAFE_INTEGER : this.scans).filter(({ id }) => chosen.has(id));
      const until = performance.now() + STEP_MS;
      // One that was moved since has another name now, and is found again by it.
      if (files.length < chosen.size) this.looked = undefined;
      waiting = this.found.differ.filter(({ id }) => chosen.has(id));
      // Whatever comes of them, none of these is asked for a second time.
      this.found.differ = this.found.differ.filter(({ id }) => !chosen.has(id));
      for await (const [file, bytes] of this.originals(files, stop)) {
        let done: Compared | AgainUndo;
        waiting = waiting.filter(({ id }) => id !== file.id);
        if (bytes === ONLY_CLOUD) { left.push({ name: file.name, why: 'cloud' }); continue; }
        // One that cannot be written must not take along what is needed to undo the others.
        try {
          const text = bytes && await this.words(file, bytes, stop);
          done = text === null ? 'gone' : this.write(file, text);
        } catch {
          stop.throwIfAborted();
          left.push({ name: file.name, why: 'failed' });
          continue;
        }
        if (typeof done === 'object') { read += 1; if (done.expect) undo.push(done); }
        else if (done !== 'same' || file.kind === 'pdf') left.push({ name: file.name, why: done === 'edited' || done === 'same' ? done : 'away' });
        this.sort(file, typeof done === 'object' ? 'same' : done);
        if (!ids && waiting.length && performance.now() > until) { this.found.differ.unshift(...waiting); break; }
      }
    } catch (error) {
      // What was done until Autopilot was paused is told, and the rest still waits.
      if (!isPause(error)) throw error;
      this.found.differ.unshift(...waiting);
      if (!read && !left.length) throw error;
    } finally {
      this.busy = false;
      // Files of a source that was paused before or meanwhile are left out, and must be found again once it goes on.
      if (this.passed || this.looked !== this.paused().sources) this.looked = undefined;
    }
    return { read, more: this.found.differ.length, undo, left };
  }

  /** Whether the person has to be asked before these are taken back. Nothing is written. */
  asks(items: readonly AgainUndo[]) {
    return items.some(({ record, version, expect }) => {
      try {
        const today = this.history.latest(record);
        return today?.id === expect && !today.deleted && replaced(this.history.find(record, version).data, today.data).length > 0;
      } catch (error) { if (!(error instanceof LumenError)) throw error; return false; }
    });
  }

  /** Brings the old texts back, except where something was changed since. When the person has to be asked first, none of them is. */
  undo(items: readonly AgainUndo[]) {
    return this.store.db.transaction(() => {
      let back = 0;
      for (const { record, version, expect } of items) {
        try { this.history.restore(record, version, true, expect); back += 1; } catch (error) { if (!(error instanceof LumenError) || error.code === 'restore_hidden') throw error; }
      }
      return { back, lost: items.length - back };
    })();
  }

  private sort(file: Candidate, how: Compared, final?: boolean) {
    for (const list of [this.found.differ, this.found.edited, this.found.away]) {
      const at = list.findIndex(({ id }) => id === file.id);
      if (at >= 0) list.splice(at, 1);
    }
    if (how === 'same') return;
    const { id, name, record, kind, source } = file;
    const held = how === 'gone' ? this.store.db.query("SELECT json_extract(data, '$.text') AS text FROM records WHERE id = ?").get(record.id) as { text: string | null } | null : null;
    const dates = kind === 'sheet' && SHIFTED.test(held?.text ?? '');
    // Without an original nobody can tell whether a file of the kind that never had one is right, so it is named only when it is wrong for certain.
    if (how === 'gone' && (kind === 'pdf' || source?.kind === 'upload' && !dates)) return;
    this.found[how === 'gone' ? 'away' : how].push({ id, name, record, kind, ...(dates ? { dates } : {}), ...(how === 'differ' && final ? { final } : {}) });
  }

  private async compareAll() {
    let lost = false;
    for await (const [file, bytes] of this.originals(this.candidates(this.scans), this.closed.signal)) {
      // Nothing is said about it, and it is looked for again the next time Lumen starts.
      if (bytes === ONLY_CLOUD) { lost = true; continue; }
      if (file.kind === 'pdf') {
        // Its pages are only seen when the person asks, for that takes a while.
        const { how, final } = !bytes ? { how: 'gone' as const } : await this.unseen(bytes) ? this.compare(file) : { how: 'same' as const };
        lost ||= !bytes;
        this.sort(file, how, final);
        continue;
      }
      const text = bytes && await this.words(file, bytes, this.closed.signal);
      const { how, final } = text ? this.compare(file, text) : { how: 'gone' as const };
      this.sort(file, how, final);
    }
    if (!this.scans) return;
    if (this.found.differ.some(({ kind }) => kind === 'pdf')) void prepareReader().catch(() => {});
    // Not every PDF is opened again each time Lumen starts, when there is nothing to say about any of them.
    else if (!lost && !this.passed && !this.paused().pdfs) this.store.setSetting(SCANS_SINCE, `${PDF_READER} ${this.scans = 0}`);
  }

  /** Whether a PDF has pages without text of their own. */
  private async unseen(bytes: Buffer) {
    try { return Boolean((await extractDocument(bytes, PDF, this.closed.signal, undefined, { see: false })).unseen); } catch (error) {
      this.closed.signal.throwIfAborted();
      if (error instanceof LumenError) return false;
      throw error;
    }
  }

  /** Which sources are paused, and how many files of theirs an older version read. Nothing in a paused source is opened. */
  private paused() {
    const rows = this.store.db.query(`SELECT s.id, count(r.id) AS n, count(r.id) FILTER (WHERE ${IS_PDF}) AS pdfs FROM mind_sources s LEFT JOIN mind_files f ON f.source_id = s.id AND ${OLDER}
      LEFT JOIN records r ON r.id = f.record_id AND r.deleted = 0 WHERE s.paused = 1 GROUP BY s.id ORDER BY s.id`).all(this.since, this.scans) as { id: string; n: number; pdfs: number }[];
    const pdfs = rows.reduce((sum, { id, pdfs }) => sum + (readsPictures(this.store, id) ? pdfs : 0), 0);
    return { sources: rows.map(({ id }) => id).join(' '), pdfs, files: rows.reduce((sum, { n, pdfs }) => sum + n - pdfs, pdfs) };
  }

  /** Word files, Excel files, emails and PDFs that an older version read, and whose record is still there. `scans` is the moment for PDFs. */
  private candidates(scans: number): Candidate[] {
    const named = (path: string) => TYPES[extname(path).toLowerCase()];
    const files = this.store.db.query(`SELECT f.source_id AS source, s.kind, s.path AS root, f.path, f.record_id AS record
      FROM mind_files f JOIN mind_sources s ON s.id = f.source_id AND s.paused = 0 JOIN records r ON r.id = f.record_id AND r.deleted = 0
      WHERE ${OLDER} ORDER BY s.created_at, f.source_id, f.path`).all(this.since, scans) as Row[];
    // A file whose name says that it may hold passwords stays closed, also one that an older version did open.
    const allowed = new Map(files.map(({ source }) => [source, new Allowed(this.store, source)]));
    const kept = this.store.db.query(`SELECT i.id, i.title AS name, i.mime, i.hash AS blob, r.id AS record FROM raw_inputs i JOIN raw_extracts x ON x.raw_id = i.id
      JOIN records r ON r.collection_id = i.collection_id AND r.deleted = 0 AND EXISTS (SELECT 1 FROM record_versions v WHERE v.record_id = r.id AND v.raw_id = i.id)
      WHERE i.collection_id = ? AND i.kind = 'file' AND (i.mime IN (?, ?, ?) AND x.text IS NOT NULL AND x.recorded_at < ? OR i.mime = ? AND x.recorded_at < ?) GROUP BY i.id ORDER BY i.ts`)
      .all(LIBRARY, DOCX, XLSX, MAIL, this.since, PDF, scans) as { id: string; name: string; mime: string; blob: string; record: string }[];
    return [
      ...files.filter((row) => !allowed.get(row.source)!.held(row.path)).map((row) => ({
        id: `${row.source}/${row.path}`, name: row.path.split('/').at(-1)!, record: { id: row.record, collectionId: LIBRARY }, ...named(row.path)!,
        source: { id: row.source, kind: row.kind, path: row.root, file: row.path },
      })),
      ...kept.map((row) => ({ id: row.id, name: row.name, record: { id: row.record, collectionId: LIBRARY }, mime: row.mime, kind: KIND_OF.get(row.mime)!, blob: row.blob })),
    ].filter((file) => this.sees(file));
  }

  /** PDFs are read again for their scanned pages, so only where pictures may be read. */
  private sees({ kind, source, record }: Candidate) {
    return kind !== 'pdf' || (source ? readsPictures(this.store, source.id) : seesRecord(this.store, record.id));
  }

  /**
   * The bytes of each file, or null when they are gone or cannot be read. One that changed since is left to the next look at its
   * folder. One that is only in iCloud is not opened, for macOS would fetch it.
   */
  private async *originals(files: readonly Candidate[], signal: AbortSignal): AsyncGenerator<[Candidate, Buffer | null | typeof ONLY_CLOUD]> {
    let open: { id: string; files: Map<string, FoundFile> | null } | undefined;
    for (const file of files) {
      signal.throwIfAborted();
      if (!this.on()) throw new LumenError(PAUSED, 409);
      // Switched off since this began.
      if (!this.sees(file)) { this.passed = true; continue; }
      if (file.blob) {
        yield [file, await Bun.file(this.raw.path(file.blob)).arrayBuffer().then((bytes) => Buffer.from(bytes), () => null)];
        continue;
      }
      const { id, kind, path, file: name } = file.source!;
      if (!this.store.db.query('SELECT 1 FROM mind_sources WHERE id = ? AND paused = 0').get(id)) { this.passed = true; continue; }
      // Lumen keeps no original of a file that was added by itself.
      if (kind === 'upload') { yield [file, null]; continue; }
      if (cloud.only(kind === 'zip' ? path : join(path, name))) { yield [file, ONLY_CLOUD]; continue; }
      if (open?.id !== id) {
        const found = await (async () => (kind === 'zip' ? listZip(path) : await walkFolder(path, signal)).files)().catch(() => null);
        open = { id, files: found && new Map(found.map((item) => [item.path, item])) };
      }
      const now = open.files?.get(name);
      const row = this.store.db.query('SELECT size, mtime FROM mind_files WHERE source_id = ? AND path = ?').get(id, name) as { size: number; mtime: number } | null;
      if (!row || now && (now.size !== row.size || now.mtime !== row.mtime)) continue;
      // Another file in the place of one that was let in is not opened.
      const same = now && new Allowed(this.store, id).opened(now);
      if (now && !same) continue;
      yield [file, same ? await same.read().catch(() => null) : null];
    }
  }

  private async words(file: Candidate, bytes: Buffer, signal: AbortSignal) {
    try {
      const { text, late, unready } = await extractDocument(bytes, file.mime, signal, undefined, { locale: this.store.getSetting('mind.locale') ?? undefined, ms: file.kind === 'pdf' ? PDF_MS : undefined });
      if ((late || unready) && !readHere(text)) throw new LumenError(unready ? UNREADY : LATE);
      // A PDF without any words was read all the same.
      return redactStoredText(text).trim() || (file.kind === 'pdf' ? '' : null);
    } catch (error) {
      signal.throwIfAborted();
      // Only time or the reader was missing, so it is still there to be read.
      if (error instanceof LumenError && (error.code === LATE || error.code === UNREADY)) throw error;
      if (error instanceof LumenError) return null;
      throw error;
    }
  }

  /** Without a text, the file is a PDF with pages that nobody has seen yet. */
  private compare(file: Candidate, text?: string): { how: Compared; data?: RecordData; final?: boolean } {
    const live = this.store.db.query('SELECT data FROM records WHERE id = ? AND deleted = 0').get(file.record.id) as { data: string } | null;
    // Deleted, or another file's by now: there is nothing to say about it.
    if (!live) return { how: 'same' };
    const data = JSON.parse(live.data) as RecordData;
    const stored = String(data.text ?? '');
    if (file.kind === 'pdf' && text !== undefined && !readHere(text)) return { how: 'same' };
    if (file.source) {
      const row = this.store.db.query('SELECT text_hash AS hash, record_id AS record FROM mind_files WHERE source_id = ? AND path = ?').get(file.source.id, file.source.file) as { hash: string | null; record: string | null } | null;
      if (!row || row.record !== file.record.id) return { how: 'same' };
      return { how: text !== undefined && same(start(text), row.hash) ? 'same' : same(stored, row.hash) ? 'differ' : 'edited', data };
    }
    const row = this.store.db.query('SELECT text FROM raw_extracts WHERE raw_id = ?').get(file.id) as { text: string | null } | null;
    // Of a scan there was no text at all.
    const kept = row?.text?.trim() ?? (row && file.kind === 'pdf' ? '' : undefined);
    if (kept === undefined) return { how: 'same' };
    return { how: kept === text ? 'same' : stored === start(kept) ? 'differ' : 'edited', data, final: text === undefined ? kept.length > LIMITS.longtext : lasting(kept, text) };
  }

  /** Compares once more and writes, in one step, so that a change by the person or a deletion in between wins. */
  private write(file: Candidate, text: string): Compared | AgainUndo {
    return this.store.db.transaction((): Compared | AgainUndo => {
      const { how, data } = this.compare(file, text);
      // Looked at now, so it is not offered again.
      if (how === 'same' && file.kind === 'pdf') {
        if (file.source) this.store.db.query('UPDATE mind_files SET updated_at = ? WHERE source_id = ? AND path = ?').run(Date.now(), file.source.id, file.source.file);
        else this.store.db.query('UPDATE raw_extracts SET recorded_at = ? WHERE raw_id = ?').run(Date.now(), file.id);
      }
      if (how !== 'differ') return how;
      // The look at its folder has this file open just now, and will write what it finds.
      if (file.source && !this.store.db.query("SELECT 1 FROM mind_files WHERE source_id = ? AND path = ? AND state = 'done'").get(file.source.id, file.source.file)) throw new LumenError('again_busy', 409);
      const [stored, next] = [String(data!.text ?? ''), start(text)];
      const before = this.history.latest(file.record.id);
      // Topics that are not the ones Lumen found in the text were typed by the person.
      const path = file.source?.file ?? file.name;
      const found = foundIn(data!.topics, stored, path, this.people());
      if (next !== stored) asWritten(() => this.store.updateRecord(file.record.id, { ...data, text: next, ...(found && { topics: fileTopics(next, path, this.people()).join(', ') }) }, undefined, 'import'));
      if (file.source) {
        this.store.db.query('UPDATE mind_files SET text_hash = ?, reason = ?, updated_at = ? WHERE source_id = ? AND path = ?')
          .run(hash(next), cutOf(text), Date.now(), file.source.id, file.source.file);
      } else this.raw.extracted(file.id, text, null);
      const after = this.history.latest(file.record.id);
      return { record: file.record.id, version: before?.id ?? 0, expect: next !== stored && before && after ? after.id : 0 };
    }).immediate();
  }
}
