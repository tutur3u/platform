import { homedir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { awakeTimeout } from '../data/awake';
import { classifyFile, extractDocument } from '../data/text-extract';
import { withVersionContext } from '../data/history-context';
import type { Lens } from '../data/history-types';
import { RAW_MAX_BYTES } from '../data/raw-types';
import type { Store } from '../db/store';
import { type Field, LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import { localDay } from '../guidance/facts';
import { ensurePrivateDir } from '../paths';
import { redactStoredText } from '../secrets/redact';
import type { Timeline } from './events';
import { deleteAll, fileTitle, planRemoval, type RemovalPlan } from './import-removal';
import { forgetUndo, isUndone, PutBacks, rememberUndo } from './put-back';
import { checkFolder, type FoundFile, listZip, type Look, skipped, SourceAway, walkFolder } from './files';
import { LiveRead } from './live-reads';
import { CUT, cutReason, IS_CUT, shareOf, uncounted } from './read-share';
import { topics } from './terms';
import { type FileState, LIBRARY, type Source, type SourceKind } from './types';

const LIBRARY_FIELDS: Field[] = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'text', label: 'Text', type: 'longtext' },
  { key: 'topics', label: 'Topics', type: 'text' },
  { key: 'source', label: 'Source', type: 'text' },
  { key: 'path', label: 'File', type: 'text' },
  { key: 'modified', label: 'Modified', type: 'date' },
];
const UPLOAD_CHUNK = 8 * 1024 * 1024;
const UPLOAD_MAX = 2 * 1024 * 1024 * 1024;
const TEXT_FILES = new Set(['log', 'rst', 'org', 'tex', 'tsv', 'yaml', 'yml', 'xml', 'markdown', 'text', 'srt', 'vtt']);

type SourceRow = { id: string; kind: SourceKind; path: string; name: string; paused: number; created_at: number; scanned_at: number | null; error: string | null };
type FileRow = { path: string; size: number; mtime: number; text_hash: string | null; record_id: string | null; state: FileState; reason: string | null };
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** The reason a file has while it is read. It stays if Lumen ends meanwhile, so the next start passes over that file. */
const STOPPED = 'data_file_stopped';
/** A drive that no longer answers must not hold up every other file. */
const OPEN_MS = 120_000;
/** How long an upload may wait for its next part before it counts as given up. */
const UNFINISHED_MS = 24 * 60 * 60_000;
const UNFINISHED = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.part$/;
/** Reasons that can pass without a change of the file: it was not allowed, or its folder was away for a moment. */
const PASSING = ['mind_no_access', 'mind_missing'];
const code = (error: unknown) => error instanceof LumenError ? error.code : 'data_file_invalid';

function within<T>(work: Promise<T>, ms: number, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const done = awakeTimeout(() => reject(new LumenError('data_file_heavy')), ms);
    const stop = () => reject(signal!.reason);
    signal?.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => { done(); signal?.removeEventListener('abort', stop); });
  });
}

export type Progress = (current: string, done: number, total: number) => void;

/** Folders and zips Lumen reads, and the record each file became. Files themselves are never changed. */
export class Sources {
  private readonly uploads: string;
  /** The file being read now, whose row says it stopped Lumen until it has been read. */
  private open: { id: string; path: string } | null = null;
  /** What is known about each source only while Lumen runs, for its page. */
  readonly live = new Map<string, LiveRead>();
  readonly returning: PutBacks;

  constructor(private readonly store: Store, private readonly home: string, private readonly timeline: Timeline, private readonly now: () => number = Date.now) {
    this.uploads = join(home, 'uploads');
    this.returning = new PutBacks(store);
  }

  private get db() { return this.store.db; }

  list(): Source[] {
    const rows = this.db.query("SELECT * FROM mind_sources WHERE kind != 'upload' ORDER BY created_at DESC, rowid DESC").all() as SourceRow[];
    const counts = this.db.query('SELECT source_id, state, count(*) AS n FROM mind_files WHERE NOT (source_id = ? AND path = ?) GROUP BY source_id, state')
      .all(this.open?.id ?? '', this.open?.path ?? '') as { source_id: string; state: FileState; n: number }[];
    const cut = new Map((this.db.query("SELECT source_id AS id, count(*) AS n FROM mind_files WHERE state = 'done' AND " + IS_CUT + ' GROUP BY source_id').all() as { id: string; n: number }[])
      .map(({ id, n }) => [id, n]));
    return rows.map((row) => {
      const files = { done: 0, skipped: 0, failed: 0, missing: 0 };
      for (const count of counts) if (count.source_id === row.id) files[count.state] = count.n;
      return { id: row.id, kind: row.kind, path: row.path, name: row.name, paused: Boolean(row.paused), undone: isUndone(this.store, row.id), createdAt: row.created_at, scannedAt: row.scanned_at, error: row.error, files, cut: cut.get(row.id) ?? 0 };
    });
  }

  private row(id: string) {
    const row = this.db.query('SELECT * FROM mind_sources WHERE id = ?').get(id) as SourceRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }

  /** Connects folders and zips by path, exactly as given: "Plans " and "Plans" can lie side by side. One already connected stays as it is. */
  async connect(paths: string[]) {
    const checked: { kind: SourceKind; path: string }[] = [];
    for (const given of paths) {
      const input = given.replace(/^~(?=$|[\\/])/, homedir());
      if (!isAbsolute(input)) throw new LumenError('mind_missing', 404);
      const path = resolve(input);
      const stats = existsSync(path) ? lstatSync(path) : null;
      if (stats?.isFile() && extname(path).toLowerCase() === '.zip') {
        listZip(path);
        checked.push({ kind: 'zip', path });
      } else checked.push({ kind: 'folder', path: await checkFolder(path, this.home) });
    }
    for (const item of checked) this.insert(item.kind, item.path, basename(item.path));
    return this.list();
  }

  private insert(kind: SourceKind, path: string, name: string) {
    const id = randomUUID();
    const added = this.db.query('INSERT OR IGNORE INTO mind_sources (id, kind, path, name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, path, redactStoredText(name).slice(0, 200), this.now()).changes;
    if (added && kind !== 'upload') this.timeline.add({ kind: 'source', sourceId: id, detail: name });
    return added ? id : (this.db.query('SELECT id FROM mind_sources WHERE path = ?').get(path) as { id: string }).id;
  }

  pause(id: string, paused: boolean) {
    this.row(id);
    // Reading on would pass over every file whose record the undo deleted, also after they were put back.
    if (!paused && isUndone(this.store, id)) throw new LumenError('import_undone', 409);
    this.db.query('UPDATE mind_sources SET paused = ? WHERE id = ?').run(Number(paused), id);
    return this.list();
  }

  /** What would go and what would stay if the records of a source were deleted now. */
  plan(id: string): RemovalPlan {
    const { goes: _, ...plan } = this.counted(id);
    return plan;
  }

  private counted(id: string) {
    const row = this.row(id);
    const live = this.live.get(id);
    return planRemoval(this.store, id, !row.paused && Boolean(live && (live.pending.size || live.state === 'reading' || (!live.looked && live.state === 'looking'))));
  }

  /** Counts again and deletes, both in the caller's transaction, so that nothing goes that the person did not see counted. */
  private deleteSeen(id: string, seen: string) {
    const plan = this.counted(id);
    if (plan.token !== seen) throw new LumenError('import_changed', 409);
    return deleteAll(this.store, plan.goes);
  }

  /** Disconnects a source. Its records stay, unless `seen` names the ones that the person agreed to delete. */
  remove(id: string, seen?: string) {
    const row = this.db.transaction(() => {
      const source = this.row(id);
      if (this.returning.has(id)) throw new LumenError('import_coming_back', 409);
      const count = seen === undefined ? 0 : this.deleteSeen(id, seen).versions.length;
      forgetUndo(this.store, id);
      this.db.query('DELETE FROM mind_sources WHERE id = ?').run(id);
      this.timeline.add({ kind: 'removed', count, detail: source.name });
      return source;
    }).immediate();
    this.live.delete(id);
    this.returning.forget(id);
    // Only a copy the user uploaded belongs to Lumen. A connected zip or folder is left alone.
    if (row.path.startsWith(this.uploads)) rmSync(row.path, { force: true });
    return this.list();
  }

  /** Deletes the records of a source and pauses it. The source stays, with the way to put them back. */
  undo(id: string, seen: string) {
    this.db.transaction(() => {
      const row = this.row(id);
      if (isUndone(this.store, id)) throw new LumenError('import_undone', 409);
      // Files that were added one by one share a source without a page, so there would be no way back.
      if (row.kind === 'upload') throw new LumenError('invalid_request');
      const deleted = this.deleteSeen(id, seen);
      if (!deleted.versions.length) throw new LumenError('invalid_request');
      rememberUndo(this.store, id, deleted, this.now(), Boolean(row.paused));
      this.db.query('UPDATE mind_sources SET paused = 1 WHERE id = ?').run(id);
    }).immediate();
    return this.list();
  }

  /**
   * Puts the records of an undone import back, step by step while Lumen goes on. The source then goes on as it was before
   * the undo, and `after` is called. The promise ends with the work and never fails; the page asks for the state.
   */
  putBack(id: string, after: () => void = () => {}): Promise<void> {
    this.row(id);
    if (isUndone(this.store, id)) this.library();
    let whole = false;
    return this.returning.start(id, (paused) => {
      this.db.query('UPDATE mind_sources SET paused = ? WHERE id = ?').run(Number(paused), id);
      whole = true;
    }).then(() => { if (whole) after(); });
  }

  /** Receives a zip in parts, so its size is not bound by one request. */
  upload(input: { id?: string; name: string; offset: number; data: string; last: boolean }) {
    if (input.data.length > Math.ceil(UPLOAD_CHUNK * 4 / 3) + 8) throw new LumenError('data_size', 413);
    const id = input.id ?? randomUUID();
    ensurePrivateDir(this.uploads);
    const part = join(this.uploads, `${id}.part`);
    const bytes = Buffer.from(input.data, 'base64');
    // Measured and written through the same open file.
    const file = openSync(part, 'a', 0o600);
    let fits = false;
    try {
      const { size } = fstatSync(file);
      fits = size === input.offset && size + bytes.length <= UPLOAD_MAX;
      if (fits) appendFileSync(file, bytes);
    } finally { closeSync(file); }
    if (!fits) {
      rmSync(part, { force: true });
      throw new LumenError('data_size', 413);
    }
    if (!input.last) return { id };
    const path = join(this.uploads, `${id}.zip`);
    renameSync(part, path);
    try { listZip(path); } catch (error) { rmSync(path, { force: true }); throw error; }
    this.insert('zip', path, input.name);
    return { id, sources: this.list() };
  }

  /** Removes what is left of uploads that were given up. Only Lumen writes files with these names here. */
  tidy() {
    if (!existsSync(this.uploads) || !lstatSync(this.uploads).isDirectory()) return;
    for (const name of readdirSync(this.uploads)) {
      if (!UNFINISHED.test(name)) continue;
      const path = join(this.uploads, name);
      const stats = lstatSync(path, { throwIfNoEntry: false });
      if (stats?.isFile() && this.now() - stats.mtimeMs > UNFINISHED_MS) rmSync(path, { force: true });
    }
  }

  /**
   * Reads one dropped file straight into the library. `folder` is where it lay in a folder that was dropped, with its name.
   * Without bytes, it is one the browser did not send, of `size`: it is only noted why.
   */
  async file(name: string, bytes: Buffer | null, folder?: string, size = 0) {
    const source = this.insert('upload', 'upload', 'Added files');
    const path = `${randomUUID()}/${folder ?? basename(name)}`;
    // Somebody who drops a whole folder has not chosen the keys in it, but has chosen the folder, whatever its name is.
    const closed = !bytes || (folder !== undefined && skipped(folder.slice(folder.indexOf('/') + 1)));
    const result = await this.read(source, null, { path, size: bytes?.length ?? size, mtime: this.now(), read: async () => {
      if (closed) throw new LumenError(bytes ? 'mind_secret' : 'mind_no_access');
      return bytes;
    } });
    if (result.state !== 'done') throw new LumenError(result.reason ?? 'data_file_invalid');
    this.timeline.add({ kind: 'captured', recordId: result.recordId!, detail: basename(name) });
    return this.kept(result.recordId!, Boolean(shareOf(result.reason)));
  }

  /** Adds a text that did not come from a file, such as a web page. */
  text(title: string, text: string, origin: string) {
    this.library();
    const safe = redactStoredText(text);
    const [record] = this.store.createRecords(LIBRARY, [{
      title: title.slice(0, 200), text: safe.slice(0, LIMITS.longtext), topics: topics(text).join(', '),
      source: origin.slice(0, 500), path: null, modified: localDay(this.now()),
    }], 'import');
    return this.kept(record!.id, safe.trimEnd().length > LIMITS.longtext);
  }

  /** Adds a file whose original stays with Lumen too, as `rawId`. The text is empty when there is nothing in it to read. */
  original(name: string, text: string, rawId: string, lens: Lens) {
    this.library();
    const whole = redactStoredText(text).trim();
    const kept = whole.slice(0, LIMITS.longtext).trim();
    const [record] = withVersionContext(this.db, { actor: 'import', kind: 'process', rawId, lens }, () => this.store.createRecords(LIBRARY, [{
      title: redactStoredText(titleOf(name)).slice(0, 200), text: kept || null, topics: topics(kept).join(', '), source: null, path: name.slice(0, 1_000), modified: localDay(this.now()),
    }], 'import'));
    this.timeline.add({ kind: 'captured', recordId: record!.id, detail: name });
    return this.kept(record!.id, whole.length > LIMITS.longtext);
  }

  private kept(recordId: string, cut: boolean) {
    if (cut) this.timeline.add({ kind: 'cut', recordId });
    return { record: this.store.links.describe(recordId)!, cut };
  }

  /** Reads what changed since the last pass, a file at a time so the app stays responsive. */
  async scan(signal: AbortSignal, progress: Progress) {
    const total = { read: 0, cut: 0 };
    const rows = this.db.query("SELECT * FROM mind_sources WHERE kind != 'upload' AND paused = 0 ORDER BY created_at").all() as SourceRow[];
    const reads = rows.map((source) => {
      const live = this.live.get(source.id) ?? new LiveRead();
      live.state = 'waiting';
      this.live.set(source.id, live);
      return { source, live };
    });
    try {
      for (const { source, live } of reads) {
        signal.throwIfAborted();
        try {
          const look = live.begin();
          const { files, truncated, empty } = source.kind === 'zip' ? listZip(source.path, look) : await walkFolder(source.path, signal, look);
          // What is left where a drive was looks like this, so nothing it held is called missing.
          if (empty && this.db.query("SELECT 1 FROM mind_files WHERE source_id = ? AND state != 'missing'").get(source.id)) throw new SourceAway('mind_emptied');
          const done = await this.sync(source, live, look, files, truncated, signal, progress);
          total.read += done.read;
          total.cut += done.cut;
          // A source paused on the way was not read to its end, so it does not say it was.
          if (done.whole) this.finish(source.id, truncated ? 'mind_truncated' : null);
        } catch (error) {
          signal.throwIfAborted();
          // A disconnected drive must not mark everything it held as missing.
          if (source.error !== code(error)) this.timeline.add({ kind: 'error', sourceId: source.id, detail: code(error) });
          this.finish(source.id, code(error));
        } finally {
          live.end(this.now());
        }
      }
    } finally {
      for (const { live } of reads) if (live.state === 'waiting') live.end(this.now());
    }
    return total;
  }

  private finish(id: string, error: string | null) {
    this.db.query('UPDATE mind_sources SET scanned_at = ?, error = ? WHERE id = ?').run(this.now(), error, id);
  }

  private async sync(source: SourceRow, live: LiveRead, look: Look, files: FoundFile[], truncated: boolean, signal: AbortSignal, progress: Progress) {
    const known = new Map((this.db.query('SELECT path, size, mtime, text_hash, record_id, state, reason FROM mind_files WHERE source_id = ?')
      .all(source.id) as FileRow[]).map((row) => [row.path, row]));
    const changed: FoundFile[] = [];
    for (const file of files) {
      const row = known.get(file.path);
      // A long file that an earlier version did not count is read once more, only to say how long it is.
      // The size and time are those of the file that could not be opened, so only opening it tells that it can be read now.
      // A newer Lumen reads kinds of files that an older one passed over.
      if (!row || row.state === 'missing' || row.size !== file.size || row.mtime !== file.mtime || (row.reason === 'data_file_format' && fileType(file.path)) || (row.state === 'done' && uncounted(row.reason)) || (row.reason !== null && PASSING.includes(row.reason) && await file.opens?.())) changed.push(file);
    }
    // What a folder held that cannot be opened now is not gone. It keeps its state, so it still counts as found.
    const found = new Set(files.map((file) => file.path));
    const hidden = [...known.values()].filter((row) => row.state !== 'missing' && !found.has(row.path) && look.locked.some((folder) => row.path.startsWith(`${folder}/`)));
    look.files += hidden.length;
    live.read(look, files, changed, this.now());
    const counts = { added: 0, updated: 0, cut: 0, skipped: 0, failed: 0 };
    const last: { added?: string; updated?: string; cut?: string } = {};
    let cut = 0;
    /** A record deleted for good while files are read is not named any more, and neither is its file. */
    const erased = (record: string | null | undefined) => Boolean(record) && !this.db.query('SELECT 1 FROM records WHERE id = ?').get(record!);
    /** What was read is on the timeline however reading ends. Quitting closes the database right after, so this cannot wait. */
    const tell = () => {
      for (const kind of ['added', 'updated', 'cut', 'skipped', 'failed'] as const) {
        const count = counts[kind];
        counts[kind] = 0;
        const recordId = kind === 'skipped' || kind === 'failed' ? undefined : last[kind];
        if (count) this.timeline.add({ kind, count, sourceId: source.id, recordId: erased(recordId) ? undefined : recordId });
      }
    };
    signal.addEventListener('abort', tell, { once: true });
    try {
      for (const [index, file] of changed.entries()) {
        signal.throwIfAborted();
        if (!this.db.query('SELECT 1 FROM mind_sources WHERE id = ? AND paused = 0').get(source.id)) return { read: index, cut, whole: false };
        progress(`${source.name}/${file.path}`, index, changed.length);
        live.current = file.path;
        const previous = known.get(file.path) ?? null;
        const result = await this.read(source.id, previous, file, source.name, signal);
        if (result.state === 'undone') return { read: index, cut, whole: false };
        if (result.state === 'done') {
          const kind = result.created ? 'added' : 'updated';
          if (result.created || result.changed) {
            for (const item of shareOf(result.reason) ? [kind, 'cut'] as const : [kind] as const) { counts[item] += 1; last[item] = result.recordId ?? undefined; }
            if (shareOf(result.reason)) cut += 1;
          }
        } else counts[result.state] += 1;
        live.done(file.path, this.now());
        await Bun.sleep(0);
      }
      const kept = new Set(hidden);
      const gone = truncated ? [] : [...known.values()].filter((row) => row.state !== 'missing' && !found.has(row.path) && !kept.has(row));
      for (const row of gone) this.db.query("UPDATE mind_files SET state = 'missing', updated_at = ? WHERE source_id = ? AND path = ?").run(this.now(), source.id, row.path);
      if (gone.length) this.timeline.add({ kind: 'missing', count: gone.length, sourceId: source.id, detail: gone.find((row) => !erased(row.record_id))?.path });
      return { read: changed.length, cut, whole: true };
    } finally {
      signal.removeEventListener('abort', tell);
      tell();
    }
  }

  private async read(sourceId: string, previous: FileRow | null, file: FoundFile, sourceName = '', signal?: AbortSignal) {
    const save = (state: FileState, reason: string | null, recordId: string | null, textHash: string | null) =>
      this.db.query(`INSERT OR REPLACE INTO mind_files (source_id, path, size, mtime, text_hash, record_id, state, reason, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sourceId, file.path, file.size, file.mtime, textHash, recordId, state, reason, this.now());
    /** A record deleted for good since this look began takes the hash of its text along. */
    const oldHash = () => previous?.record_id && !this.db.query('SELECT 1 FROM records WHERE id = ?').get(previous.record_id)
      ? null : previous?.text_hash ?? null;
    /** The file is the same as when it was cut, so only its length is missing. */
    const recount = previous?.state === 'done' && uncounted(previous.reason) && previous.size === file.size && previous.mtime === file.mtime;
    const counted = (total: number | null) => {
      save('done', cutReason(total), previous!.record_id, oldHash());
      return { state: 'done' as const, reason: cutReason(total), created: false, changed: false, recordId: previous!.record_id };
    };
    const stop = (state: 'skipped' | 'failed', reason: string) => {
      // What was read of it stays read, also when it cannot be read again just to count it.
      if (recount && oldHash()) return counted(null);
      save(state, reason, previous?.record_id ?? null, oldHash());
      return { state, reason, created: false, changed: false, recordId: null };
    };
    let text: string;
    try {
      const mime = fileType(file.path);
      if (!mime) return stop('skipped', 'data_file_format');
      if (mime === 'old') return stop('skipped', 'data_file_old');
      if (mime === 'media') return stop('skipped', 'data_media_needs_setup');
      if (file.size > RAW_MAX_BYTES) return stop('skipped', 'data_size');
      // An empty value after redaction or extraction has nothing to learn from.
      const extract = async () => (await extractDocument(await within(file.read(), OPEN_MS, signal), mime, signal)).text;
      text = redactStoredText(await (signal ? this.marked(sourceId, previous, file, signal, extract) : extract())).trim();
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof SourceAway) throw error;
      return stop('failed', code(error));
    }
    if (!text) return stop('skipped', 'data_empty_text');
    const reason = text.length > LIMITS.longtext ? cutReason(text.length) : null;
    // Trimmed as when it is saved: a cut that ends in a space must not look like an edit by the user.
    const kept = text.slice(0, LIMITS.longtext).trim();
    try {
      return this.db.transaction(() => {
        this.library();
        // The import was undone while this file was open. It stays as it was, so it is read when the import is put back.
        if (isUndone(this.store, sourceId)) {
          if (previous) this.db.query('UPDATE mind_files SET size = ?, mtime = ?, state = ?, reason = ? WHERE source_id = ? AND path = ?')
            .run(previous.size, previous.mtime, previous.state, previous.reason, sourceId, file.path);
          else this.db.query('DELETE FROM mind_files WHERE source_id = ? AND path = ?').run(sourceId, file.path);
          return { state: 'undone' as const, reason: null, created: false, changed: false, recordId: null };
        }
        const textHash = hash(kept);
        const live = previous?.record_id ? this.store.db.query('SELECT data FROM records WHERE id = ? AND deleted = 0').get(previous.record_id) as { data: string } | null : null;
        // A record the user deleted stays deleted, whatever happens to its file.
        if (previous?.record_id && !live) {
          save('skipped', 'mind_deleted', previous.record_id, oldHash());
          return { state: 'skipped' as const, reason: 'mind_deleted', created: false, changed: false, recordId: null };
        }
        // Whatever the person did with the record since stays as it is.
        if (live && recount && reason) return counted(text.length);
        const modified = localDay(file.mtime || this.now());
        if (live && previous) {
          const data = JSON.parse(live.data);
          // Text the user edited here is theirs. The file's newer version does not replace it.
          const stored = String(data.text ?? '');
          // Earlier versions remembered the space at the end of a cut text, which the record never had.
          const edited = !['', ' ', '\n', '\n\n'].some((end) => hash(stored + end) === previous.text_hash);
          // Topics that are not the ones Lumen found in the text were typed by the user.
          const found = String(data.topics ?? '') === topics(stored).join(', ');
          const changed = !edited && textHash !== previous.text_hash;
          if (changed) this.store.updateRecord(previous.record_id!, { ...data, text: kept, ...(found && { topics: topics(kept).join(', ') }), modified }, undefined, 'import');
          save('done', edited ? 'mind_edited' : reason, previous.record_id, edited ? previous.text_hash : textHash);
          return { state: 'done' as const, reason, created: false, changed, recordId: previous.record_id };
        }
        const [record] = this.store.createRecords(LIBRARY, [{
          title: fileTitle(file.path), text: kept, topics: topics(kept).join(', '), source: sourceName,
          path: sourceName ? redactStoredText(file.path).slice(0, 1_000) : basename(file.path).slice(0, 1_000), modified,
        }], 'import');
        save('done', reason, record!.id, hash(String(record!.data.text ?? '')));
        return { state: 'done' as const, reason, created: true, changed: true, recordId: record!.id };
      })();
    } catch (error) {
      return stop('failed', code(error));
    }
  }

  /** Marks a file before it is opened, so one that ends Lumen is not opened again at every start. */
  private async marked<T>(id: string, previous: FileRow | null, file: FoundFile, signal: AbortSignal, work: () => Promise<T>) {
    // The row as it is now. Its record may have been deleted for good since this look began, and took the hash along.
    const before = this.db.query('SELECT size, mtime, state, reason FROM mind_files WHERE source_id = ? AND path = ?').get(id, file.path) as Pick<FileRow, 'size' | 'mtime' | 'state' | 'reason'> | null;
    // Quitting or pausing is not the file's doing. The database closes right after, so this cannot wait.
    const forget = () => {
      // Another reason means the record was deleted for good while its file was read, and that stays.
      if (before) this.db.query('UPDATE mind_files SET size = ?, mtime = ?, state = ?, reason = ? WHERE source_id = ? AND path = ? AND reason = ?')
        .run(before.size, before.mtime, before.state, before.reason, id, file.path, STOPPED);
      else this.db.query('DELETE FROM mind_files WHERE source_id = ? AND path = ?').run(id, file.path);
    };
    signal.throwIfAborted();
    this.db.query(`INSERT INTO mind_files (source_id, path, size, mtime, record_id, state, reason, updated_at) VALUES (?, ?, ?, ?, ?, 'failed', ?, ?)
      ON CONFLICT (source_id, path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, state = excluded.state, reason = excluded.reason, updated_at = excluded.updated_at`)
      .run(id, file.path, file.size, file.mtime, previous?.record_id ?? null, STOPPED, this.now());
    this.open = { id, path: file.path };
    signal.addEventListener('abort', forget, { once: true });
    try { return await work(); } catch (error) {
      // Neither is a drive that went away.
      if (error instanceof SourceAway) forget();
      throw error;
    } finally {
      signal.removeEventListener('abort', forget);
      this.open = null;
    }
  }

  /** Makes the dataset for files when it is not there. */
  library() {
    if (this.store.listCollections().some((item) => item.id === LIBRARY)) return;
    if (this.db.query('UPDATE collections SET deleted = 0 WHERE id = ?').run(LIBRARY).changes === 0) {
      this.store.createCollection({ id: LIBRARY, name: 'Library', icon: 'LibraryBig', fields: LIBRARY_FIELDS });
    }
  }

  files(id: string, state: string | null) {
    this.row(id);
    const rows = this.db.query(`SELECT path, size, state, reason, record_id AS recordId, updated_at AS updatedAt FROM mind_files
      WHERE source_id = ? AND path IS NOT ? AND (? IS NULL OR state = ? OR (? = 'cut' AND state = 'done' AND ${IS_CUT})) ORDER BY updated_at DESC, path LIMIT 300`).all(id, this.open?.id === id ? this.open.path : null, state, state, state) as
      { path: string; size: number; state: FileState; reason: string | null; recordId: string | null; updatedAt: number }[];
    return rows.map((row) => {
      const share = shareOf(row.reason);
      return share ? { ...row, reason: CUT, share } : row;
    });
  }

  /** Tries files again that failed, for example after a key or format problem was fixed: all, those with one reason, or one. */
  retry(id: string, only: { reason?: string; path?: string } = {}) {
    this.row(id);
    return { changed: this.db.query(`UPDATE mind_files SET mtime = -1 WHERE source_id = ? AND state IN ('failed', 'skipped')
      AND coalesce(reason, '') != 'mind_deleted' AND (? IS NULL OR reason = ?) AND (? IS NULL OR path = ?)`)
      .run(id, only.reason ?? null, only.reason ?? null, only.path ?? null, only.path ?? null).changes };
  }
}

const titleOf = (name: string) => name.slice(0, name.length - extname(name).length).replace(/[_]+/g, ' ').trim() || name;

export function fileType(path: string) {
  const extension = extname(path).slice(1).toLowerCase();
  if (TEXT_FILES.has(extension)) return 'text/plain';
  try {
    const { mime, media } = classifyFile(path);
    return media ? 'media' : mime;
  } catch (error) {
    return code(error) === 'data_file_old' ? 'old' : null;
  }
}
