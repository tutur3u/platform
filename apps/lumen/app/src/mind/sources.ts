import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, rmSync } from 'node:fs';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { withinAwake } from '../data/awake';
import { holdsAnyKey } from '../data/code-keys';
import { isCode } from '../data/code-types';
import { LATE, readerReady, UNREADY } from '../data/picture-run';
import { MAIL } from '../data/mail-notes';
import { withVersionContext } from '../data/history-context';
import type { Lens } from '../data/history-types';
import { RAW_MAX_BYTES } from '../data/raw-types';
import type { Store } from '../db/store';
import { LIMITS } from '../domain/fields';
import { LumenError } from '../errors';
import { localDay } from '../guidance/facts';
import { asWritten } from '../secrets/hidden';
import { redactStoredText } from '../secrets/redact';
import type { Timeline } from './events';
import { fileTitle, planRemoval, type RemovalPlan } from './import-removal';
import { forgetUndo, PutBacks } from './put-back';
import { OtherFile } from './file-mark';
import { checkFolder, type FoundFile, listZip, type Look, skipped, SourceAway } from './files';
import { checkPlace, isPackage, written } from './large-folders';
import { LetIn } from './let-in';
import { LiveRead } from './live-reads';
import { fileTopics, foundIn, namesOf } from './file-topics';
import { code, fileType, titleOf } from './file-type';
import { asKept, COLUMNS, type FileRow, type Held, movedGroups, type Outcome, type Pass, type SameSize, wasBefore } from './moved-files';
import { moveRecord, pathWritten } from './moved-record';
import { technical, toRead, unneededIn } from './not-needed';
import { fileText, forgetPictures, isPicture, notSeen, pagesLeftOut, pagesNow, PICTURES_OFF, pictureSwitch, picturesOf, readsNow, readsPictures, SeenLater, setPictures, stillClosed, waitsInCloud } from './picture-files';
import { CUT, cutOf, cutReason, IS_CUT, shareOf, uncounted } from './read-share';
import { Allowed, forgetAllowed, keepClosed, SECRET, secretName } from './secret-files';
import { chooseCode, CODE, CODE_KEY, codeChoice, codeRecords, codeWaits, heldNames, SourceCode } from './source-code';
import { beginSteps, forgetSteps } from './step-log';
import { topics } from './terms';
import { type FileState, LIBRARY, LIBRARY_FIELDS, MAILS_NOW, MOVED, type Source, type SourceKind } from './types';
import { isUndone, leavingWith } from './undo-note';
import { Uploads } from './uploads';

type SourceRow = { id: string; kind: SourceKind; path: string; name: string; paused: number; created_at: number; scanned_at: number | null; error: string | null };
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
/** The reason a file has while it is read. It stays if Lumen ends meanwhile, so the next start passes over that file. */
const STOPPED = 'data_file_stopped';
/** A drive that no longer answers must not hold up every other file. */
const OPEN_MS = 120_000;
/** Reasons that can pass without a change of the file: it was not allowed, or its folder was away for a moment. */
const PASSING = ['mind_no_access', 'mind_missing'];

export type Progress = (current: string, done: number, total: number) => void;

/** Folders and zips Lumen reads, and the record each file became. Files themselves are never changed. */
export class Sources {
  private readonly uploads: Uploads;
  /** The file being read now, whose row says it stopped Lumen until it has been read. */
  open: { id: string; path: string } | null = null;
  /** What is known about each source only while Lumen runs, for its page. */
  readonly live = new Map<string, LiveRead>();
  readonly returning: PutBacks;
  readonly code: SourceCode;
  readonly letIn: LetIn;
  private readonly people: () => ReadonlySet<string>;

  constructor(private readonly store: Store, private readonly home: string, private readonly timeline: Timeline, private readonly now: () => number = Date.now) {
    this.uploads = new Uploads(home, now);
    this.returning = new PutBacks(store);
    this.code = new SourceCode(store, this.returning, (id) => this.row(id), (id, seen) => this.agreed(id, seen, true));
    this.letIn = new LetIn(store);
    this.people = namesOf(store);
  }

  private get db() { return this.store.db; }

  list(): Source[] {
    const rows = this.db.query("SELECT * FROM mind_sources WHERE kind != 'upload' ORDER BY created_at DESC, rowid DESC").all() as SourceRow[];
    const counts = this.db.query('SELECT source_id, state, count(*) AS n FROM mind_files WHERE NOT (source_id = ? AND path = ?) GROUP BY source_id, state')
      .all(this.open?.id ?? '', this.open?.path ?? '') as { source_id: string; state: FileState; n: number }[];
    const cut = new Map((this.db.query("SELECT source_id AS id, count(*) AS n FROM mind_files WHERE state = 'done' AND " + IS_CUT + ' GROUP BY source_id').all() as { id: string; n: number }[])
      .map(({ id, n }) => [id, n]));
    return rows.map((row) => {
      const files = { done: 0, skipped: 0, failed: 0, missing: 0, unneeded: 0 };
      for (const count of counts) if (count.source_id === row.id) files[count.state] = count.n;
      for (const { state } of this.unneeded(row.id).values()) { files.unneeded += 1; if (state) files[state] -= 1; }
      return { id: row.id, kind: row.kind, path: row.path, name: row.name, paused: Boolean(row.paused), undone: isUndone(this.store, row.id), leaving: leavingWith(this.store, row.id) !== null, createdAt: row.created_at, scannedAt: row.scanned_at, error: row.error, files, cut: cut.get(row.id) ?? 0,
        ...pictureSwitch(this.store, row.id) };
    });
  }

  /** The files of a source that nobody has to read. Every number on every page leaves them out by asking here. */
  unneeded(id: string) { return unneededIn(this.db, id, this.live.get(id), this.open?.id === id ? this.open.path : null); }
  toRead(id: string) { return toRead(this.live.get(id), this.unneeded(id).size); }

  private row(id: string) {
    const row = this.db.query('SELECT * FROM mind_sources WHERE id = ?').get(id) as SourceRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return row;
  }

  /** Connects folders and zips by path, exactly as given: "Plans " and "Plans" can lie side by side. One already connected stays as it is. `pictures`: the person was told that words in pictures are read too. */
  async connect(paths: string[], pictures = false) {
    const checked: { kind: SourceKind; path: string }[] = [];
    for (const given of paths) {
      const input = written(given);
      if (!isAbsolute(input)) throw new LumenError('mind_missing', 404);
      const path = resolve(input);
      const stats = existsSync(path) ? lstatSync(path) : null;
      if (stats?.isFile() && extname(path).toLowerCase() === '.zip') {
        listZip(path);
        checked.push({ kind: 'zip', path });
      } else if (stats?.isFile()) throw new LumenError('mind_not_source');
      else {
        checked.push({ kind: 'folder', path: await checkFolder(path, this.home) });
        await checkPlace(path, this.home);
        if (await isPackage(path)) throw new LumenError('mind_not_source');
      }
    }
    for (const item of checked) this.insert(item.kind, item.path, basename(item.path), pictures);
    return this.list();
  }

  private insert(kind: SourceKind, path: string, name: string, pictures = false) {
    const id = randomUUID(), now = this.now();
    const added = this.db.query('INSERT OR IGNORE INTO mind_sources (id, kind, path, name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, path, redactStoredText(name).slice(0, 200), now).changes;
    if (added) beginSteps(this.store, id, now);
    if (added && kind !== 'upload') {
      chooseCode(this.store, id, 'new');
      if (pictures) setPictures(this.store, id, true);
      this.timeline.add({ kind: 'source', sourceId: id, detail: name });
    }
    return added ? id : (this.db.query('SELECT id FROM mind_sources WHERE path = ?').get(path) as { id: string }).id;
  }

  pause(id: string, paused: boolean) {
    this.row(id);
    // Reading on would pass over every file whose record the undo deleted, also after they were put back.
    if (!paused && isUndone(this.store, id)) throw new LumenError('import_undone', 409);
    this.db.query('UPDATE mind_sources SET paused = ? WHERE id = ?').run(Number(paused), id);
    return this.list();
  }

  /** Whether the words in its pictures and scans are read. What was read already stays. */
  seePictures(id: string, on: boolean) {
    this.row(id);
    this.db.transaction(() => setPictures(this.store, id, on)).immediate();
    return this.list();
  }

  /** What would go and what would stay if the records of a source were deleted now, or only those of its code. */
  plan(id: string, code = false): RemovalPlan {
    const { goes: _, ...plan } = this.counted(id, code);
    return plan;
  }

  private counted(id: string, code = false) {
    const row = this.row(id);
    const live = this.live.get(id);
    return planRemoval(this.store, id, !row.paused && Boolean(live && (live.pending.size || live.state === 'reading' || (!live.looked && live.state === 'looking'))), code ? codeRecords(this.store, id) : undefined);
  }

  /** Counts again in the caller's transaction, so that nothing goes that the person did not see counted. */
  private agreed(id: string, seen: string, code = false) {
    const plan = this.counted(id, code);
    if (plan.token !== seen) throw new LumenError('import_changed', 409);
    return plan.goes;
  }

  /**
   * Disconnects a source. Its records stay, unless `seen` names the ones that the person agreed to delete. Then it is paused
   * and they go first, step by step like in an undo, and the source goes together with the last of them.
   */
  remove(id: string, seen?: string) {
    const goOn = this.db.transaction(() => {
      const source = this.row(id);
      this.returning.idle(id);
      const last = (count: number) => {
        for (const forget of [forgetUndo, forgetAllowed, forgetPictures, forgetSteps]) forget(this.store, id);
        this.db.query('DELETE FROM mind_sources WHERE id = ?').run(id);
        chooseCode(this.store, id, null);
        this.timeline.add({ kind: 'removed', count, detail: source.name });
      };
      const then = () => {
        this.live.delete(id);
        this.returning.forget(id);
        // Only a copy the user uploaded belongs to Lumen. A connected zip or folder is left alone.
        if (source.path.startsWith(this.uploads.folder)) rmSync(source.path, { force: true });
      };
      if (seen === undefined) { last(leavingWith(this.store, id) ?? 0); return then; }
      const goes = this.agreed(id, seen);
      this.db.query('UPDATE mind_sources SET paused = 1 WHERE id = ?').run(id);
      // Files added one by one share a source without a page, and more can be added at any time, so it is never left half gone.
      return this.returning.undo(id, goes, this.now(), Boolean(source.paused), { last, then, whole: source.kind === 'upload' });
    }).immediate();
    goOn();
    return this.list();
  }

  /**
   * Pauses a source and deletes its records. What does not go at once goes step by step while Lumen goes on. The source stays,
   * with the way to put them back. An undo that ended early can be asked for again, for the rest.
   */
  undo(id: string, seen: string) {
    const goOn = this.db.transaction(() => {
      const row = this.row(id);
      if (isUndone(this.store, id) && !this.returning.partly(id)) throw new LumenError('import_undone', 409);
      // Files that were added one by one share a source without a page, so there would be no way back.
      if (row.kind === 'upload') throw new LumenError('invalid_request');
      const goes = this.agreed(id, seen);
      if (!goes.length) throw new LumenError('invalid_request');
      this.db.query('UPDATE mind_sources SET paused = 1 WHERE id = ?').run(id);
      return this.returning.undo(id, goes, this.now(), Boolean(row.paused));
    }).immediate();
    goOn();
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

  /** Receives a zip in parts. With the last one it is connected. */
  upload(input: { id?: string; name: string; offset: number; data: string; last: boolean }) {
    const { id, path } = this.uploads.receive(input);
    if (!path) return { id };
    this.insert('zip', path, input.name);
    return { id, sources: this.list() };
  }

  tidy() { this.uploads.tidy(); }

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
    const [record] = asWritten(() => this.store.createRecords(LIBRARY, [{
      title: title.slice(0, 200), text: safe.slice(0, LIMITS.longtext), topics: topics(text).join(', '),
      source: origin.slice(0, 500), path: null, modified: localDay(this.now()),
    }], 'import'));
    return this.kept(record!.id, safe.trimEnd().length > LIMITS.longtext);
  }

  /** Adds a file whose original stays with Lumen too, as `rawId`. The text is empty when there is nothing in it to read. */
  original(name: string, text: string, rawId: string, lens: Lens) {
    this.library();
    const whole = redactStoredText(text).trim();
    const kept = whole.slice(0, LIMITS.longtext).trim();
    const [record] = withVersionContext(this.db, { actor: 'import', kind: 'process', rawId, lens }, () => asWritten(() => this.store.createRecords(LIBRARY, [{
      title: redactStoredText(titleOf(name)).slice(0, 200), text: kept || null, topics: fileTopics(kept, name, this.people()).join(', '), source: null, path: name.slice(0, 1_000), modified: localDay(this.now()),
    }], 'import')));
    this.timeline.add({ kind: 'captured', recordId: record!.id, detail: name });
    return this.kept(record!.id, whole.length > LIMITS.longtext);
  }

  private kept(recordId: string, cut: boolean) {
    if (cut) this.timeline.add({ kind: 'cut', recordId });
    return { record: this.store.links.describe(recordId)!, cut };
  }

  /**
   * Reads what changed since the last pass, a file at a time so the app stays responsive, and with `only` just in these sources.
   * Pictures come after all texts and only for `picturesMs`: with `more`, some are left, and the next pass looks for new texts first.
   */
  async scan(signal: AbortSignal, progress: Progress, picturesMs = Infinity, only?: ReadonlySet<string>) {
    const total = { read: 0, cut: 0, more: false };
    pagesNow(this.store);
    const rows = (this.db.query("SELECT * FROM mind_sources WHERE kind != 'upload' AND paused = 0 ORDER BY created_at").all() as SourceRow[]).filter(({ id }) => !only || only.has(id));
    const reads = rows.map((source) => {
      const live = this.live.get(source.id) ?? new LiveRead();
      live.state = 'waiting';
      this.live.set(source.id, live);
      return { source, live };
    });
    const later: { source: SourceRow; live: LiveRead; see: (until: number) => Promise<Pass> }[] = [];
    const failed = (source: SourceRow, error: unknown) => {
      signal.throwIfAborted();
      // A disconnected drive must not mark everything it held as missing.
      if (source.error !== code(error)) this.timeline.add({ kind: 'error', sourceId: source.id, detail: code(error) });
      this.finish(source.id, code(error));
    };
    const add = (done: Pass) => { total.read += done.read; total.cut += done.cut; };
    try {
      for (const { source, live } of reads) {
        signal.throwIfAborted();
        let see: ((until: number) => Promise<Pass>) | undefined;
        try {
          const look = live.begin();
          const { files, truncated, empty } = await this.code.files(source, signal, look);
          // What is left where a drive was looks like this, so nothing it held is called missing.
          if (empty && this.db.query("SELECT 1 FROM mind_files WHERE source_id = ? AND state != 'missing'").get(source.id)) throw new SourceAway('mind_emptied');
          const done = await this.sync(source, live, look, files, truncated, signal, progress);
          add(done);
          see = done.see;
          // Its texts are there, so questions about them need not wait for pictures. One with nothing but pictures is not read yet.
          // A source paused on the way was not read to its end, so it does not say it was.
          if (done.whole && (!see || this.db.query("SELECT 1 FROM mind_files WHERE source_id = ? AND state = 'done'").get(source.id))) this.finish(source.id, truncated ? 'mind_truncated' : null);
          if (see) later.push({ source: { ...source, error: truncated ? 'mind_truncated' : null }, live, see });
        } catch (error) {
          failed(source, error);
        } finally {
          live.end(this.now(), Boolean(see));
        }
      }
      // Not ready in time, the pictures wait for the next pass. When the reader did not start at all, each of them says so.
      if (later.length && await readerReady(signal).then(() => true, (error) => { signal.throwIfAborted(); return code(error) === UNREADY; })) {
        const until = performance.now() + picturesMs;
        for (const { source, live, see } of later) {
          signal.throwIfAborted();
          let left = false;
          try {
            live.state = 'reading';
            const done = await see(until);
            add(done);
            left = Boolean(done.left);
            total.more ||= left;
            if (done.whole) this.finish(source.id, source.error);
          } catch (error) { failed(source, error); } finally { live.end(this.now(), left); }
        }
      }
    } finally {
      for (const { live } of reads) if (live.state === 'waiting' && !total.more) live.end(this.now());
    }
    return total;
  }

  private finish(id: string, error: string | null) {
    this.db.query('UPDATE mind_sources SET scanned_at = ?, error = ? WHERE id = ?').run(this.now(), error, id);
  }

  private async sync(source: SourceRow, live: LiveRead, look: Look, files: FoundFile[], truncated: boolean, signal: AbortSignal, progress: Progress): Promise<Pass & { see?: (until: number) => Promise<Pass> }> {
    const known = new Map((this.db.query(`SELECT ${COLUMNS} FROM mind_files WHERE source_id = ?`)
      .all(source.id) as FileRow[]).map((row) => [row.path, row]));
    const changed: FoundFile[] = [];
    // Code is read only when the person asks for it: it would fill Library with files that nobody wrote down to find again.
    const waits = codeWaits(this.store, source.id);
    const allowed = new Allowed(this.store, source.id);
    // What a folder held that cannot be opened now is not gone. It keeps its state, so it still counts as found.
    const found = new Set(files.map((file) => file.path));
    const unseen = [...known.values()].filter((row) => row.state !== 'missing' && !found.has(row.path));
    const hidden = unseen.filter((row) => look.locked.some((folder) => row.path.startsWith(`${folder}/`)));
    allowed.follow(files, (truncated ? unseen : hidden).map(({ path }) => path));
    const seeing = readsPictures(this.store, source.id);
    let closed = 0;
    for (const file of files) {
      const row = known.get(file.path);
      if (allowed.held(file.path)) { closed += Number(keepClosed(this.db, source.id, file, row, this.now())); continue; }
      if (waitsInCloud(source.path, row, file)) continue;
      // A long file that an earlier version did not count is read once more, only to say how long it is. The size and time are those of the
      // file that could not be opened, so only opening it tells that it can be read now. A newer Lumen reads kinds of files that an older one passed over, and has a reason of its own for one that is only large once unpacked.
      if (!row || row.state === 'missing' || row.size !== file.size || row.mtime !== file.mtime || row.reason === SECRET || (row.reason === CODE && !waits) || readsNow(row, seeing) || (row.reason === 'data_file_format' && fileType(file.path))
        || (row.state === 'done' && uncounted(row.reason)) || (row.state === 'failed' && row.reason === 'data_size') || (row.reason !== null && PASSING.includes(row.reason) && await file.opens?.())) changed.push(file);
    }
    look.files += hidden.length;
    live.read(look, files, changed, this.now(), (path) => Boolean(known.get(path)?.record_id) || (waits && isCode(path)) || allowed.has(path));
    const counts = { added: 0, updated: 0, moved: 0, cut: 0, skipped: closed, failed: 0 };
    const last: { added?: string; updated?: string; moved?: string; cut?: string } = {};
    /** Files with code that were left out because of a key in them. Activity names them. */
    const keys: string[] = [];
    let cut = 0;
    /** Emails that an earlier version found here and did not read. The person did nothing to have them read now, so the timeline says it. */
    let mails = 0;
    /** A record deleted for good while files are read is not named any more, and neither is its file. */
    const erased = (record: string | null | undefined) => Boolean(record) && !this.db.query('SELECT 1 FROM records WHERE id = ?').get(record!);
    /** What was read is on the timeline however reading ends. Quitting closes the database right after, so this cannot wait. */
    const tell = () => {
      for (const kind of ['added', 'updated', 'moved', 'cut', 'skipped', 'failed'] as const) {
        const count = counts[kind];
        counts[kind] = 0;
        const recordId = kind === 'skipped' || kind === 'failed' ? undefined : last[kind];
        const names = kind === 'skipped' ? keys.splice(0) : [];
        if (names.length) this.timeline.add({ kind: 'skipped', count: names.length, sourceId: source.id, detail: `${CODE_KEY}: ${heldNames(names)}` });
        if (count) this.timeline.add({ kind: kind === 'moved' ? 'updated' : kind, count, sourceId: source.id, recordId: erased(recordId) ? undefined : recordId, ...(kind === 'moved' && { detail: MOVED }), ...(kind === 'added' && mails && { detail: `${MAILS_NOW}${mails}` }) });
      }
      mails = 0;
    };
    // Files in a zip often have no time, or all the same one, so nothing tells for certain which one was renamed.
    const { groups, order } = source.kind === 'folder' ? movedGroups(look, truncated, known, files, changed) : { groups: new Map<number, SameSize>(), order: changed };
    const pictures = seeing ? picturesOf(order, groups) : [];
    const seen = new Set(pictures);
    const moved = new Set<string>();
    const held: Held<Outcome>[] = [];
    const count = (file: FoundFile, result: Outcome) => {
      if (result.state === 'done') {
        const kind = result.moved ? 'moved' : result.created ? 'added' : 'updated';
        if (result.moved) { counts.moved += 1; last.moved = result.recordId ?? undefined; }
        else if (result.created || result.changed) {
          for (const item of shareOf(result.reason) ? [kind, 'cut'] as const : [kind] as const) { counts[item] += 1; last[item] = result.recordId ?? undefined; }
          if (shareOf(result.reason)) cut += 1;
        }
      } else if (result.reason === CODE_KEY) keys.push(file.path);
      else if (result.state !== 'undone' && !result.still && result.reason !== CODE && !live.aside.has(file.path)) counts[result.state] += 1; // Code that waits is asked about, not skipped.
      live.done(file.path, this.now());
    };
    const open = () => Boolean(this.db.query('SELECT 1 FROM mind_sources WHERE id = ? AND paused = 0').get(source.id));
    /** All new files of one size were read, so it is clear which of them was moved. False when the import was undone meanwhile. */
    const settle = () => {
      const read = held.splice(0);
      for (const item of read) {
        const before = wasBefore(item, read, groups.get(item.file.size)!);
        const result = (before && moveRecord({ store: this.store, timeline: this.timeline, people: this.people }, source.id, before, item)) || item.write();
        if (result.state === 'undone') return false;
        if (before && result.moved) moved.add(before.path);
        count(item.file, result);
      }
      return true;
    };
    const missing = new Set<string>();
    /** What is not there any more. While pictures wait, one of them could be a picture that is gone from its old place. */
    const leave = (waiting: boolean) => {
      const kept = new Set(hidden);
      const gone = truncated ? [] : this.code.missed(source.id, [...known.values()].filter((row) => row.state !== 'missing' && !found.has(row.path) && !kept.has(row) && !moved.has(row.path) && !missing.has(row.path)
        && !(waiting && (isPicture(row.path) || groups.has(row.size)))));
      for (const row of gone) {
        missing.add(row.path);
        this.db.query("UPDATE mind_files SET state = 'missing', updated_at = ? WHERE source_id = ? AND path = ?").run(this.now(), source.id, row.path);
      }
      // The name of a closed file stays in the list of files.
      if (gone.length) this.timeline.add({ kind: 'missing', count: gone.length, sourceId: source.id, detail: gone.find((row) => !secretName(row.path) && !erased(row.record_id))?.path });
    };
    let past = 0;
    const go = async (list: readonly FoundFile[], later: FoundFile[] | null, until = Infinity): Promise<Pass> => {
      const before = { past, cut };
      const pass = (whole: boolean, left = false): Pass => ({ read: past - before.past, cut: cut - before.cut, whole, ...(left && { left }) });
      signal.addEventListener('abort', tell, { once: true });
      try {
        for (const listed of list) {
          signal.throwIfAborted();
          if (!open()) return pass(false);
          if (held.length && held[0]!.file.size !== listed.size && !settle()) return pass(false);
          // At least one of them, or it would never end. Those that are compared stay together.
          if (past > before.past && !held.length && performance.now() > until) return pass(false, true);
          // The person may have taken it back since this look began.
          const file = new Allowed(this.store, source.id).opened(listed);
          if (!file) { live.done(listed.path, this.now()); continue; }
          progress(`${source.name}/${file.path}`, past, order.length);
          live.current = file.path;
          const previous = known.get(file.path) ?? null;
          const compared = !previous && groups.has(file.size) ? held : undefined;
          const quiet = isCode(file.path) && codeWaits(this.store, source.id);
          try {
            const result = await this.read(source.id, previous, file, source.name, signal, compared, quiet, Boolean(later) && !compared)
              .catch((error) => { if (error instanceof OtherFile) return this.letIn.replaced(source.id, file.path); throw error; });
            if (result?.state === 'undone') return pass(false);
            if (result?.created && previous?.reason === 'data_file_format' && fileType(file.path) === MAIL) mails += 1;
            if (result === undefined) live.done(file.path, this.now());
            else if (result) count(file, result);
            past += 1;
          } catch (error) {
            if (!(error instanceof SeenLater) || !later) throw error;
            later.push(listed);
          }
          await Bun.sleep(0);
        }
        signal.throwIfAborted();
        if (held.length && (!open() || !settle())) return pass(false);
        leave(Boolean(later?.length));
        return pass(true);
      } finally {
        signal.removeEventListener('abort', tell);
        tell();
      }
    };
    const done = await go(order.filter((file) => !seen.has(file)), pictures);
    return done.whole && pictures.length ? { ...done, see: (until) => go(pictures, null, until) } : done;
  }

  private async read(sourceId: string, previous: FileRow | null, file: FoundFile, sourceName: string, signal: AbortSignal | undefined, held: Held<Outcome>[] | undefined, quiet: boolean, later: boolean): Promise<Outcome | null>;
  private async read(sourceId: string, previous: FileRow | null, file: FoundFile, sourceName?: string, signal?: AbortSignal): Promise<Outcome>;
  /** With `held`, a file that could be read waits there and nothing is said about it yet. `quiet` for code that nobody asked for. With `later`, one that has to be seen is left as it was. */
  private async read(sourceId: string, previous: FileRow | null, file: FoundFile, sourceName = '', signal?: AbortSignal, held?: Held<Outcome>[], quiet = false, later = false): Promise<Outcome | null> {
    const save = (state: FileState, reason: string | null, recordId: string | null, textHash: string | null) =>
      this.db.query(`INSERT OR REPLACE INTO mind_files (source_id, path, size, mtime, text_hash, record_id, state, reason, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sourceId, file.path, file.size, file.mtime, textHash, recordId, state, reason, this.now());
    /** A record deleted for good since this look began takes the hash of its text along. */
    const oldHash = () => previous?.record_id && !this.db.query('SELECT 1 FROM records WHERE id = ?').get(previous.record_id)
      ? null : previous?.text_hash ?? null;
    /** The file is the same as when it was cut, so only its length is missing. */
    const recount = previous?.state === 'done' && uncounted(previous.reason) && previous.size === file.size && previous.mtime === file.mtime;
    const counted = (total: number | null) => {
      // The text stays the one that was read then, and so does the time.
      // It was marked before it was opened. Another reason means that its record was deleted for good meanwhile.
      this.db.query("UPDATE mind_files SET state = 'done', reason = ?, updated_at = ? WHERE source_id = ? AND path = ? AND (state = 'done' OR reason = ?)")
        .run(cutReason(total), previous!.updated_at, sourceId, file.path, STOPPED);
      return { state: 'done' as const, reason: cutReason(total), created: false, changed: false, recordId: previous!.record_id };
    };
    const stop = (state: 'skipped' | 'failed', reason: string) => {
      // What was read of it stays read, also when it cannot be read again just to count it.
      if (recount && oldHash()) return counted(null);
      save(state, reason, previous?.record_id ?? null, oldHash());
      return { state, reason, created: false, changed: false, ...(stillClosed(previous?.reason, reason) && { still: true as const }), recordId: null };
    };
    let text: string, plain: string | undefined, chars: number | undefined, exact = false, nothing = 'data_empty_text';
    try {
      // One that became a record stays text, and so does one that the person let in. A name that speaks of keys is no yes: files added by hand come here too.
      const letIn = new Allowed(this.store, sourceId).has(file.path);
      const chosen = !fileType(file.path) && (Boolean(previous?.record_id) || this.wanted === `${sourceId} ${file.path}` || (letIn && technical(file.path)));
      const mime = chosen ? 'text/plain' : fileType(file.path);
      if (!mime) return stop('skipped', 'data_file_format');
      if (mime === 'old') return stop('skipped', 'data_file_old');
      if (quiet && (!previous?.record_id || codeChoice(this.store, sourceId) === 'none')) return stop('skipped', CODE);
      const on = readsPictures(this.store, sourceId);
      const unseeable = mime === 'media' && notSeen(file.path, on);
      if (unseeable) return stop(...unseeable);
      if (file.size > RAW_MAX_BYTES) return stop('skipped', 'data_size');
      // An empty value after redaction or extraction has nothing to learn from.
      const extract = async () => fileText(file.path, mime, await withinAwake(file.read(), OPEN_MS, 'data_file_heavy', signal), { locale: this.store.getSetting('mind.locale') ?? undefined, on, later }, signal);
      const { text: whole, plain: typed, chars: all, whole: ends, looked, unseen, unready } = await (signal ? this.marked(sourceId, previous, file, signal, extract) : extract());
      // Switched off while a program looked at it, which can take long: what was seen is not kept, only what is written in it.
      if (looked && !readsPictures(this.store, sourceId)) return this.read(sourceId, previous, file, sourceName, signal, held, quiet, later);
      if (unready) pagesLeftOut(this.store);
      if (looked || unseen) nothing = looked ? 'data_no_words' : PICTURES_OFF;
      // Letters no text has: a program wrote it for itself.
      if (chosen && /[\0\ufffd]/.test(whole)) return stop('skipped', 'data_file_format');
      // Nobody agreed to keys in it, and another program may use its name by now. So it is searched each time, as code is.
      if (chosen && !letIn && holdsAnyKey(whole)) return stop('skipped', CODE_KEY);
      text = redactStoredText(whole).trim(); plain = typed; chars = ends ? text.length : all;
      exact = (mime === 'application/json' || (mime.startsWith('text/') && mime !== 'text/html')) && text === whole.trim() && text.length <= LIMITS.longtext
        // Letters that could not be read look the same, whatever they were.
        && !text.includes('\ufffd');
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof SourceAway || error instanceof OtherFile || error instanceof SeenLater) throw error;
      if (code(error) === CODE_KEY) return stop('skipped', CODE_KEY);
      // Once more at the next look. A file that takes too long every time is too much for Lumen.
      const again = previous?.reason === LATE && previous.size === file.size && previous.mtime === file.mtime;
      return stop('failed', code(error) === LATE && again ? 'data_file_heavy' : code(error));
    }
    if (!text) return stop('skipped', nothing);
    const reason = cutOf(text, chars);
    // Trimmed as when it is saved: a cut that ends in a space must not look like an edit by the user.
    const kept = text.slice(0, LIMITS.longtext).trim();
    const write = (): Outcome => { try {
      return this.db.transaction(() => {
        this.library();
        // The import was undone while this file was open. It stays as it was, so it is read when the import is put back.
        if (isUndone(this.store, sourceId)) {
          if (previous) this.db.query('UPDATE mind_files SET size = ?, mtime = ?, state = ?, reason = ?, updated_at = ? WHERE source_id = ? AND path = ?')
            .run(previous.size, previous.mtime, previous.state, previous.reason, previous.updated_at, sourceId, file.path);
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
        // Now it may give a text that fits. That replaces the old one when the person asks for it, not by counting.
        if (live && recount) return counted(shareOf(reason)?.total ?? null);
        const modified = localDay(file.mtime || this.now());
        if (live && previous) {
          const data = JSON.parse(live.data);
          // Text the user edited here is theirs. The file's newer version does not replace it.
          const stored = String(data.text ?? '');
          // Earlier versions remembered the space at the end of a cut text, which the record never had.
          const edited = !['', ' ', '\n', '\n\n'].some((end) => hash(stored + end) === previous.text_hash);
          // Topics that are not the ones Lumen found in the text were typed by the user.
          const found = foundIn(data.topics, stored, file.path, this.people());
          const changed = !edited && textHash !== previous.text_hash;
          if (changed) asWritten(() => this.store.updateRecord(previous.record_id!, { ...data, text: kept, ...(found && { topics: fileTopics(kept, file.path, this.people()).join(', ') }), modified }, undefined, 'import'));
          save('done', edited ? 'mind_edited' : reason, previous.record_id, edited ? previous.text_hash : textHash);
          return { state: 'done' as const, reason, created: false, changed, recordId: previous.record_id };
        }
        const [record] = asWritten(() => this.store.createRecords(LIBRARY, [{
          title: fileTitle(file.path), text: kept, topics: fileTopics(kept, file.path, this.people()).join(', '), source: sourceName,
          path: sourceName ? pathWritten(file.path) : basename(file.path).slice(0, 1_000), modified,
        }], 'import'));
        save('done', reason, record!.id, hash(String(record!.data.text ?? '')));
        return { state: 'done' as const, reason, created: true, changed: true, recordId: record!.id };
      })();
    } catch (error) {
      return stop('failed', code(error));
    } };
    if (!held) return write();
    // It is not in the list until it is settled, so that it is new again if Lumen ends before.
    this.db.query('DELETE FROM mind_files WHERE source_id = ? AND path = ? AND reason = ?').run(sourceId, file.path, STOPPED);
    held.push({ file, textHash: hash(kept), reason, exact, ...(plain && { plain: asKept(plain) }), write });
    return null;
  }

  /**
   * Reads one file that the person let in, and no other, also while its source is paused. The rest of the source is only
   * listed, to find it. What cannot be reached now is read at the next look, or says why it cannot.
   */
  async readOne(id: string, path: string, signal: AbortSignal) {
    const source = this.row(id);
    const { files } = await this.code.files(source, signal);
    const file = files.find((item) => item.path === path);
    if (!file) throw new LumenError('mind_missing', 404);
    const row = this.db.query(`SELECT ${COLUMNS} FROM mind_files WHERE source_id = ? AND path = ?`).get(id, path) as FileRow | null;
    // Taken back again, or read meanwhile.
    const allowed = new Allowed(this.store, id);
    if (allowed.held(path)) return;
    allowed.bind(file);
    const opened = allowed.opened(file);
    if (!opened) { this.letIn.replaced(id, path); throw new OtherFile(); }
    if (row?.state === 'done' && row.size === file.size && row.mtime === file.mtime) return;
    const { state, reason, created, changed, recordId } = await this.read(id, row, opened, source.name, signal)
      .catch((error) => { if (error instanceof OtherFile) this.letIn.replaced(id, path); throw error; });
    if (state === 'undone' || (state === 'done' && !created && !changed)) return;
    const kind = state !== 'done' ? state : created ? 'added' as const : 'updated' as const;
    this.timeline.add({ kind, count: 1, sourceId: id, recordId: recordId ?? undefined });
    if (shareOf(reason)) this.timeline.add({ kind: 'cut', count: 1, sourceId: id, recordId: recordId ?? undefined });
  }

  /** The file that is read now although its name says that nobody needs it. */
  private wanted: string | null = null;
  /** Reads one technical file as text, because the person asked for it. Without text in it, it stays as it was. */
  async readAnyway(id: string, path: string, signal: AbortSignal) {
    if (this.unneeded(id).get(path)?.why !== 'mind_technical') throw new LumenError('not_found', 404);
    // From before a look with this version. Now it is asked about like the others with such a name.
    if (new Allowed(this.store, id).held(path)) { this.letIn.replaced(id, path); throw new LumenError(SECRET, 403); }
    this.wanted = `${id} ${path}`;
    try { await this.readOne(id, path, signal); } catch (error) { this.row(id); /* Says when it was disconnected meanwhile. */ throw error; } finally { this.wanted = null; }
    if (this.db.query('SELECT 1 FROM mind_files WHERE source_id = ? AND path = ? AND reason = ?').get(id, path, CODE_KEY)) throw new LumenError(CODE_KEY, 409);
  }

  /** Marks a file before it is opened, so one that ends Lumen is not opened again at every start. */
  private async marked<T>(id: string, previous: FileRow | null, file: FoundFile, signal: AbortSignal, work: () => Promise<T>) {
    // The row as it is now. Its record may have been deleted for good since this look began, and took the hash along.
    const before = this.db.query('SELECT size, mtime, state, reason, updated_at FROM mind_files WHERE source_id = ? AND path = ?').get(id, file.path) as Pick<FileRow, 'size' | 'mtime' | 'state' | 'reason' | 'updated_at'> | null;
    // Quitting or pausing is not the file's doing. The database closes right after, so this cannot wait.
    const forget = () => {
      // Another reason means the record was deleted for good while its file was read, and that stays.
      if (before) this.db.query('UPDATE mind_files SET size = ?, mtime = ?, state = ?, reason = ?, updated_at = ? WHERE source_id = ? AND path = ? AND reason = ?')
        .run(before.size, before.mtime, before.state, before.reason, before.updated_at, id, file.path, STOPPED);
      else this.db.query('DELETE FROM mind_files WHERE source_id = ? AND path = ?').run(id, file.path);
    };
    signal.throwIfAborted();
    this.db.query(`INSERT INTO mind_files (source_id, path, size, mtime, record_id, state, reason, updated_at) VALUES (?, ?, ?, ?, ?, 'failed', ?, ?)
      ON CONFLICT (source_id, path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, state = excluded.state, reason = excluded.reason, updated_at = excluded.updated_at`)
      .run(id, file.path, file.size, file.mtime, previous?.record_id ?? null, STOPPED, this.now());
    this.open = { id, path: file.path };
    signal.addEventListener('abort', forget, { once: true });
    try { return await work(); } catch (error) {
      // Neither is a drive that went away, or another file in its place.
      if (error instanceof SourceAway || error instanceof OtherFile || error instanceof SeenLater) forget();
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
