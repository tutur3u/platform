import { randomUUID } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ENGINE_VERSION } from '../lumen/engine-version.ts';
import type { Question } from '../lumen/lumen.ts';
import type { Language } from '../lumen/text.ts';
import {
  flush,
  isThere,
  makeFolder,
  namesIn,
  remove,
  writeWhole,
} from '../this-mac/disk.ts';
import {
  type Copied,
  CopyError,
  type CopyFailure,
  failureOf,
  isInUse,
  markIn,
} from './copy.ts';
import { isUnused } from './databases.ts';
import { at } from './files.ts';
import { OF_MACOS } from './names.ts';
import {
  answerLumen,
  findHandover,
  findLumen,
  type Handover,
  type Made,
} from './find.ts';
import {
  already,
  beginAnew,
  hasOwn,
  late,
  noDatabase,
  noLumen,
  offer,
  removing,
  summary,
  unclear,
} from './text.ts';
import type { Answer, CopyOrder } from './worker.ts';

export type TakeoverHost = {
  /** The person's own folder, in which the separate Lumen keeps its data. */
  home: string;
  /** Lumen's folder of this app. */
  folder: string;
  /** A file that is there once the person has said "Not now". */
  later: string;
  language: Language;
  /** `signal` takes the question off the screen. */
  ask(question: Question, signal?: AbortSignal): Promise<number>;
  copy(order: CopyOrder, signal: AbortSignal): Promise<Answer>;
  /** Copies nothing new, and settles only what an earlier version began. */
  isOver?: boolean;
  /** Only tests change these. */
  now?(): number;
  waitMs?: number;
};

/**
 * `placed`: the copy has its place, but nobody has seen it open yet. Lumen is
 * never shown on data with this note, because `recover` takes such data away.
 */
type Note = Made & {
  state: 'placed' | 'opened';
  id: string;
  handover?: string;
  /** What the person has not been told yet: numbers, and no name. */
  news?: Copied;
};
const NOTE = 'takeover.json';
/** Earlier data of this app that made room, and copies that never opened. */
const SET_ASIDE = /^data\.(?:before|aside)-/;
const NEVER_OPENED = /^data\.aside-/;
const UNFINISHED = /^data\.new-[0-9a-f-]{36}$/;
const ID = /^[0-9a-f-]{36}$/;
/** An engine that was ended with the app needs a moment to be gone. */
const GONE_WITHIN_MS = 5_000;
const DATABASE = ['lumen.db', 'lumen.db-wal'];
const COPY_ON_WRITE = constants.COPYFILE_FICLONE;
const FILES = ['raw', 'uploads'];

/**
 * How many keys Lumen still has to take out of the keychain. It does that only
 * from this folder, and notes them here. Null: the note is unclear.
 */
function keysToRemove(folder: string): number | null {
  const path = join(folder, 'key-removals.json');
  if (!isThere(path)) return 0;
  try {
    const { removals } = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(removals) ? removals.length : null;
  } catch {
    return null;
  }
}

/**
 * Files and kept recordings lie beside the database, and so do keys that a
 * person has moved out of the keychain. Names of keys alone are no data.
 */
const hasFilesOrKeys = (folder: string) =>
  isThere(join(folder, 'secrets.json')) ||
  keysToRemove(folder) === null ||
  FILES.some((part) =>
    namesIn(join(folder, part)).some((name) => !name.startsWith('.'))
  ) ||
  namesIn(join(folder, 'voice')).some((name) => /\.(?:kept|sound)$/.test(name));

const sizeIn = (folder: string, name: string) =>
  at(join(folder, name))?.size ?? 0;
/** The engine follows a link, and one that leads nowhere holds nothing. */
const sizeBehind = (folder: string, name: string) =>
  statSync(join(folder, name), { throwIfNoEntry: false })?.size ?? 0;
const hasDatabase = (folder: string) => sizeBehind(folder, 'lumen.db') > 0;
/** Its last saves lie beside the real file, where nobody looks here. */
const hasLinkedDatabase = (folder: string) =>
  at(join(folder, 'lumen.db'))?.isSymbolicLink() === true;
/**
 * What this app and the engine put into a folder before it has a database. The
 * session token and the note of a running engine come after it. The engine
 * needs a journal only until its new, still empty file has a write-ahead log.
 */
const BEFORE_IT =
  /^(?:sample-packs|lumen\.db-(?:shm|journal)|lumen\.instance\.lock(?:\.clear(?:-journal)?|\.[0-9a-f]{12}\.tmp)?)$/;
/** Anything else in a folder without a database says that it had one. */
const hasLostDatabase = (folder: string) =>
  !hasDatabase(folder) &&
  namesIn(folder).some(
    (name) =>
      !OF_MACOS.test(name) &&
      !BEFORE_IT.test(name) &&
      // With content, a log belongs to a database that is or was there. So
      // does a link, wherever it leads.
      !(DATABASE.includes(name) && sizeIn(folder, name) === 0)
  );
/** What Lumen itself takes for a sign of a lost database, and since when. */
const SIGNS = [
  ...['session-token', 'key-generations.json'],
  ...(ENGINE_VERSION.localeCompare('0.7.2', 'en', { numeric: true }) < 0
    ? []
    : [
        ...['secrets.json', 'preferences.json'],
        ...['audit-signing.pem', 'deleted-projects.json'],
      ]),
];
/**
 * Whether Lumen itself says that the database of this folder is lost, and starts
 * nothing. It goes by these signs since 0.7.1. Without one it begins anew.
 */
const saysItIsLost = (folder: string) =>
  SIGNS.some((name) => existsSync(join(folder, name))) ||
  sizeBehind(folder, 'lumen.db-wal') > 0 ||
  (
    [
      ['projects', /^[0-9a-f-]{36}$/],
      ['raw', /^[0-9a-f]{64}$/],
      ['backups', /\.db$/],
      ['uploads', /\.zip$/],
      ['voice', /\.(?:kept|sound)$/],
    ] as const
  ).some(([part, own]) =>
    namesIn(join(folder, part)).some((name) => own.test(name))
  );

/**
 * Brings the data of the separate Lumen into this app: as a copy, only if this
 * app has none of its own, and never half of it.
 */
export class Takeover {
  readonly #host: TakeoverHost;
  readonly #data: string;
  readonly #now: () => number;
  /** The person has said yes, and Lumen opens next. */
  #isWanted = false;
  #isAsking = false;
  /** In place, but not opened yet. */
  #placed: Note | null = null;

  constructor(host: TakeoverHost) {
    this.#host = host;
    this.#data = join(host.folder, 'data');
    this.#now = host.now ?? Date.now;
  }

  /**
   * Why the last look at this app's Lumen could not tell. `removing`: it holds
   * nothing of a person, but still has to take a key out of the keychain.
   */
  #unclear: 'busy' | 'full' | 'unread' | 'removing' | null = null;

  get isPlaced(): boolean {
    return this.#placed !== null;
  }

  /**
   * The separate Lumen has data, and nobody has put anything into this app's
   * Lumen yet. A copy counts as used, also one of a Lumen that nobody has used.
   * A lost database has a question of its own.
   */
  get isLeft(): boolean {
    try {
      if (this.#placed || !this.#mayHaveLumen) return false;
      if (this.#isLost !== false) return false;
      if (!hasDatabase(this.#data)) return true;
      if (this.#earlier() !== null) return false;
      if (this.#isFree() || this.#unclear === 'removing') return true;
      // After a copy that never opened, what was here before is back, and may
      // well be unused. Without one, it can be the work of a person.
      return this.#unclear !== null && this.#hasNeverOpened();
    } catch {
      // Rather say it once too often than begin empty without a word.
      return true;
    }
  }

  /** A folder that nobody may read can hold data. */
  get #mayHaveLumen(): boolean {
    try {
      return findLumen(this.#host.home) !== null;
    } catch {
      return true;
    }
  }

  /** Nothing can be copied from a folder that nobody may read. */
  get #lumen(): string | null {
    const { home, isOver } = this.#host;
    try {
      return isOver ? null : findLumen(home);
    } catch {
      return null;
    }
  }

  /** A click in Lumen that has no answer yet. */
  get #click(): Handover | null {
    try {
      return findHandover(this.#host.home, this.#now());
    } catch {
      return null;
    }
  }

  get #handover(): Handover | null {
    return this.#host.isOver ? null : this.#click;
  }

  /**
   * After a click in Lumen: says there which copy is in use here, or that
   * nothing was copied. While nobody can tell, the click stays open.
   */
  decline(): void {
    const asked = this.#click;
    if (asked && this.#isLost !== null)
      this.#answer(asked.id, this.#earlier());
  }

  /** The person has just clicked in Lumen to bring its data here. */
  get isExpected(): boolean {
    return this.#click !== null;
  }

  /**
   * Asks whether to copy, and copies nothing yet: that happens when Lumen opens.
   * After "Not now" it asks only if the person asks for it. `signal` ends the
   * question without an answer.
   */
  async offer(isAskedFor: boolean, signal?: AbortSignal): Promise<boolean> {
    const { later, language, ask } = this.#host;
    if (this.#isAsking || (!isAskedFor && isThere(later))) return false;
    this.#isAsking = true;
    try {
      // If not, Lumen's page says what is wrong and offers another try.
      if (!(await this.#settled())) return isAskedFor;
      const why = !this.#lumen
        ? noLumen(language)
        : this.#isFree()
          ? null
          : this.#isHere();
      if (why) {
        if (isAskedFor) await ask(why);
        return false;
      }
      this.#isWanted = await this.#agrees(false, signal);
      return this.#isWanted;
    } finally {
      this.#isAsking = false;
    }
  }

  /** Nothing is copied before this yes, also after a click in Lumen. */
  async #agrees(isFromLumen: boolean, signal?: AbortSignal): Promise<boolean> {
    const { later, language } = this.#host;
    const button = await this.#ask(offer(language, isFromLumen), signal);
    if (button === undefined) return false;
    if (button === 1) remove(later);
    else writeFileSync(later, '', { mode: 0o600 });
    return button === 1;
  }

  /** Undefined: Lumen was closed first, and a later answer counts no more. */
  async #ask(
    question: Question,
    signal?: AbortSignal
  ): Promise<number | undefined> {
    const { ask } = this.#host;
    if (!signal) return ask(question);
    if (signal.aborted) return undefined;
    const closed = Promise.withResolvers<undefined>();
    const end = () => closed.resolve(undefined);
    // Before the box gets the signal: closing it also gives an answer, and that
    // one must come second.
    signal.addEventListener('abort', end, { once: true });
    try {
      return await Promise.race([ask(question, signal), closed.promise]);
    } finally {
      signal.removeEventListener('abort', end);
    }
  }

  /**
   * Sets a copy aside that has never opened, and removes what an interrupted one
   * left. While an engine has the folder, nothing happens and the note stays. A
   * folder without this copy's own mark is never touched.
   */
  recover(): void {
    const { folder } = this.#host;
    this.#placed = null;
    if (!isThere(folder)) return;
    for (const name of namesIn(folder))
      if (UNFINISHED.test(name)) remove(join(folder, name));
    const note = this.#note();
    if (note?.state !== 'placed' || isInUse(this.#data)) return;
    if (markIn(this.#data) === note.id) {
      // Nobody has worked with it. It is kept all the same, in case that is wrong.
      renameSync(this.#data, join(folder, `data.aside-${note.id}`));
      flush(folder);
    }
    const before = this.#before(note.id);
    if (!isThere(this.#data) && isThere(before)) {
      renameSync(before, this.#data);
      flush(folder);
    }
    remove(join(folder, NOTE));
    if (note.handover) this.#answer(note.handover, null);
  }

  /**
   * Before the engine starts. Null: Lumen can open, with a copy in its place or
   * with what was there. `copying` runs when the work begins.
   */
  async prepare(
    signal: AbortSignal,
    copying: () => void
  ): Promise<CopyFailure | null> {
    if (!(await this.#settled(signal))) return 'busy';
    // Lumen was closed in the meantime, so nobody is asked.
    if (signal.aborted) return 'cancelled';
    const isWanted = this.#isWanted;
    this.#isWanted = false;
    if (this.#isLost === false) {
      const why = await this.#bring(isWanted, signal, copying);
      if (why || this.#placed) return why;
    } else {
      const asked = this.#handover;
      if (asked) this.#answer(asked.id, null);
    }
    // Also after a question or a copy, because that can take a while.
    return this.#mayBegin(signal);
  }

  /** Null: Lumen can open what is here, or the person lets it begin anew. */
  async #mayBegin(signal: AbortSignal): Promise<CopyFailure | null> {
    const isLost = this.#isLost;
    if (isLost === null) return 'unread';
    try {
      if (!isLost || saysItIsLost(this.#data)) return null;
    } catch {
      return 'unread';
    }
    // Lumen would begin with a new database, so the person decides that.
    const button = await this.#ask(beginAnew(this.#host.language), signal);
    return button === 1 ? null : 'lost';
  }

  /** Null: a copy has its place, or nothing was to be copied. */
  async #bring(
    isWanted: boolean,
    signal: AbortSignal,
    copying: () => void
  ): Promise<CopyFailure | null> {
    const { language } = this.#host;
    // Closing Lumen waits for this, so it can't wait for an answer.
    const ask = (question: Question) => this.#ask(question, signal);
    const asked = this.#handover;
    const from = this.#lumen;
    if (!from) return null;
    const handover = asked?.id;
    if (asked?.isLate) {
      this.#answer(asked.id, null);
      await ask(late(language));
      return null;
    }
    if (!handover && !isWanted) {
      if (!(await this.offer(false, signal))) return null;
      this.#isWanted = false;
    }
    /** What is here stays as it is, and the person hears why. */
    const stay = async () => {
      if (handover) this.#answer(handover, this.#earlier());
      // A lost database has a question of its own, which comes next.
      if (this.#isLost === false) await ask(this.#isHere());
      return null;
    };
    if (!this.#isFree()) return stay();
    if (handover && !(await this.#agrees(true, signal))) {
      this.#answer(handover, null);
      return null;
    }
    if (signal.aborted) return 'cancelled';
    copying();
    try {
      if (handover) await this.#untilClosed(from, signal);
      const copied = await this.#copy(from, signal);
      // Something may have come here since the first look.
      if (!this.#isFree()) {
        this.recover();
        return await stay();
      }
      this.#place(copied, handover);
      return null;
    } catch (error) {
      const { why } = failureOf(error);
      if (handover) this.#answer(handover, null);
      return why;
    }
  }

  /**
   * The engine has opened the data that is here, and Lumen is shown next. Throws
   * if that can't be noted. The note on the disk counts, whoever wrote it: from
   * now on the person adds to this data. The answer comes until `told`.
   */
  opened(): Question | null {
    const note = this.#note() ?? this.#placed;
    if (!note) return null;
    const { handover, ...rest } = note;
    if (note.state === 'placed') {
      try {
        this.#write({ ...rest, state: 'opened' });
      } catch (error) {
        // Written, but perhaps not yet out of the disk's own memory.
        if (this.#note()?.state !== 'opened') throw error;
      }
      this.#placed = null;
      if (handover) this.#answer(handover, note);
    }
    if (!note.news || markIn(this.#data) !== note.id) return null;
    try {
      const { language, home, folder } = this.#host;
      const isAtHome = folder.startsWith(`${home}/`);
      const place = isAtHome ? `~${folder.slice(home.length)}` : folder;
      const aside = { count: this.#setAside(), place };
      return summary(language, note.news, aside);
    } catch {
      // Written by a version that counted something else.
      return null;
    }
  }

  /** The person has read what `opened` said. */
  told(): void {
    const note = this.#note();
    if (note?.state !== 'opened' || !note.news) return;
    const { news: _, ...rest } = note;
    try {
      this.#write(rest);
    } catch {
      console.warn('[takeover] That the person was told could not be noted');
    }
  }

  #setAside(): number {
    try {
      return namesIn(this.#host.folder).filter((n) => SET_ASIDE.test(n)).length;
    } catch {
      return 0;
    }
  }

  #hasNeverOpened = () =>
    namesIn(this.#host.folder).some((name) => NEVER_OPENED.test(name));

  /** A copy has its place, but nobody has seen it open. */
  get #isUnsettled(): boolean {
    return this.#note()?.state === 'placed';
  }

  /**
   * False: an engine still has a copy that nobody has seen open. After an abort
   * the answer says nothing.
   */
  async #settled(signal?: AbortSignal): Promise<boolean> {
    const { waitMs = GONE_WITHIN_MS } = this.#host;
    const until = Date.now() + Math.min(waitMs, GONE_WITHIN_MS);
    for (;;) {
      this.recover();
      if (!this.#isUnsettled) return true;
      if (signal?.aborted) return true;
      if (Date.now() >= until) return false;
      await sleep(250);
    }
  }

  #answer(id: string, made: Made | null): void {
    answerLumen(this.#host.home, id, made, this.#now());
  }

  /** The copy that is this app's data now. Null if its data began here. */
  #earlier(): Made | null {
    if (this.#isLost !== false) return null;
    const note = this.#note();
    if (note?.state !== 'opened' || markIn(this.#data) !== note.id) return null;
    return Number.isSafeInteger(note.at) ? note : null;
  }

  /** Why nothing more can be copied. */
  #isHere(): Question {
    const { language } = this.#host;
    const isLost = this.#isLost;
    if (isLost === null) return unclear(language, 'unread');
    if (isLost) return noDatabase(language);
    const made = this.#earlier();
    if (made) return already(language, made.at);
    if (this.#unclear === 'removing') return removing(language);
    return this.#unclear ? unclear(language, this.#unclear) : hasOwn(language);
  }

  #unfinished = () => join(this.#host.folder, `data.new-${randomUUID()}`);
  #before = (id: string) => join(this.#host.folder, `data.before-${id}`);

  /** Without it, the data stays: only whole and checked copies get its place. */
  #note(): Note | null {
    try {
      const text = readFileSync(join(this.#host.folder, NOTE), 'utf8');
      const note = JSON.parse(text) as Note;
      return ID.test(note.id) ? note : null;
    } catch {
      return null;
    }
  }

  #write(note: Note): void {
    writeWhole(join(this.#host.folder, NOTE), JSON.stringify(note));
  }

  /** This app's Lumen was used, and its database is gone. Null: unclear. */
  get #isLost(): boolean | null {
    try {
      return isThere(this.#data) && hasLostDatabase(this.#data);
    } catch {
      return null;
    }
  }

  /** Whether nobody has put anything into this app's Lumen. Unclear means no. */
  #isFree(): boolean {
    this.#unclear = null;
    if (!isThere(this.#data)) return true;
    const look = this.#unfinished();
    try {
      if (isInUse(this.#data)) {
        this.#unclear = 'busy';
        return false;
      }
      const projects = join(this.#data, 'projects');
      const parts = namesIn(projects)
        .filter((name) => !OF_MACOS.test(name))
        .map((name) => join(projects, name));
      const folders = [this.#data, ...parts];
      if (folders.some(hasFilesOrKeys)) return false;
      if (folders.some(hasLostDatabase)) return false;
      if (folders.some(hasLinkedDatabase)) return false;
      mkdirSync(look, { mode: 0o700 });
      const isEmpty = folders.filter(hasDatabase).every((folder, number) => {
        const place = join(look, String(number));
        mkdirSync(place, { mode: 0o700 });
        // This happens at every start, so a large one takes no time or space.
        for (const name of DATABASE)
          if (isThere(join(folder, name)))
            copyFileSync(join(folder, name), join(place, name), COPY_ON_WRITE);
        return isUnused(join(place, 'lumen.db'));
      });
      if (!isEmpty || folders.every((folder) => keysToRemove(folder) === 0))
        return isEmpty;
      this.#unclear = 'removing';
      return false;
    } catch (error) {
      this.#unclear = failureOf(error).why === 'full' ? 'full' : 'unread';
      return false;
    } finally {
      remove(look);
    }
  }

  /** Lumen quits after it has opened this app, which can take a moment. */
  async #untilClosed(from: string, signal: AbortSignal): Promise<void> {
    const until = Date.now() + (this.#host.waitMs ?? 120_000);
    while (isInUse(from)) {
      if (signal.aborted) throw new CopyError('cancelled');
      if (Date.now() > until) throw new CopyError('open');
      await sleep(250);
    }
  }

  async #copy(from: string, signal: AbortSignal): Promise<Copied> {
    const { folder, copy } = this.#host;
    makeFolder(folder);
    // A connected program may just have looked into Lumen, so once more.
    for (let isLast = false; ; isLast = true) {
      const to = this.#unfinished();
      const order = { from, to, place: this.#data };
      const answer = await copy(order, signal);
      if ('copied' in answer) {
        if (signal.aborted) throw new CopyError('cancelled');
        if (markIn(to) !== answer.copied.id) throw new CopyError('failed');
        return answer.copied;
      }
      // If its process was ended, nobody else has cleared this away.
      remove(to);
      if (answer.failure !== 'changed' || isLast)
        throw new CopyError(answer.failure);
    }
  }

  /** From the first name on, `recover` can put everything back. */
  #place(copied: Copied, handover?: string): void {
    const { folder } = this.#host;
    const made = namesIn(folder).find(
      (name) =>
        UNFINISHED.test(name) && markIn(join(folder, name)) === copied.id
    );
    if (!made) throw new CopyError('failed');
    const { id, records, at } = copied;
    const note: Note = {
      ...{ state: 'placed', id, records, at, news: copied },
      ...(handover && { handover }),
    };
    this.#write(note);
    if (isThere(this.#data)) renameSync(this.#data, this.#before(copied.id));
    renameSync(join(folder, made), this.#data);
    flush(folder);
    this.#placed = note;
  }
}
