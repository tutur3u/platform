import { StorageRefused } from '../this-mac/guarded-store.ts';
import {
  type Board,
  BadBoard,
  cleaned,
  MOST,
  photosOf,
  readBoard,
  wordsOf,
  writeBoard,
} from '../../shared/vision/board.ts';
import type { VisionRow } from '../../shared/vision/calls.ts';
import { Changed } from '../this-mac/apps/entries.ts';
import { type Db, meta, setMeta } from '../this-mac/database.ts';
import { NotAllowed } from '../this-mac/fields.ts';
import { copyId, StoreFull } from '../this-mac/leaf.ts';
import type { CopyKind } from '../this-mac/place.ts';
import { BadPhoto, cleanWebp } from './webp.ts';

/** What the file holds at most, the trash included. Never lower these. */
export const ROOM = {
  boards: 200,
  content: 20_000_000,
  photos: 100_000_000,
};
/** On this many different days of use, the trash still holds a board. */
const TRASH_DAYS = 30;
const WEEK = 7;

export type BoardFields = { title: string; content: string };
export type BoardRow = BoardFields & {
  id: string;
  created_at: number;
  changed_at: number;
  deleted_at: number | null;
};
export type VisionStoreOptions = {
  now(): Date;
  /** Makes a copy of the whole file. False if there was nothing to copy. */
  copy(kind: CopyKind): boolean;
  copyFailed(error: unknown): void;
};

const COLUMNS = 'id, title, content, created_at, changed_at, deleted_at';
const localDate = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

function titleOf(value: string): string {
  const title = cleaned(value);
  if (title.length > MOST.boardTitle) throw new NotAllowed('title', 'too long');
  return title;
}
function boardOf(value: string): Board {
  try {
    return readBoard(value);
  } catch (error) {
    if (!(error instanceof BadBoard)) throw error;
    throw new NotAllowed('content', error.message);
  }
}
const lineOf = (words: string): string =>
  words.slice(0, 300).toWellFormed().replace(/\s+/g, ' ').slice(0, 200);

/** The boards and their photos. Every change is one step: all of it or none. */
export class VisionStore {
  readonly db: Db;
  readonly #options: VisionStoreOptions;
  /**
   * Photos that "Undo" and "Redo" may still bring back, by the board that had
   * them since the app started. Those steps end with the app, and so does this.
   */
  readonly #had = new Map<string, Set<string>>();
  /** Photos that came in and are on no board yet. */
  readonly #new = new Set<string>();

  constructor(db: Db, options: VisionStoreOptions) {
    this.db = db;
    this.#options = options;
  }

  /** The one changed last on top. */
  boards(): VisionRow[] {
    return this.#rows('deleted_at IS NULL ORDER BY changed_at DESC, id');
  }
  trash(): VisionRow[] {
    return this.#rows('deleted_at IS NOT NULL ORDER BY deleted_at DESC, id');
  }
  find(typed: string): VisionRow[] {
    const plain = (text: string) =>
      text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .replace(/đ/gi, 'd')
        .toLowerCase();
    const wanted = plain(typed).split(/\s+/).filter(Boolean);
    return this.#all('deleted_at IS NULL ORDER BY changed_at DESC, id')
      .filter(({ title, words }) => {
        const text = plain(`${title}\n${words}`);
        return wanted.every((word) => text.includes(word));
      })
      .map(({ row }) => row);
  }
  #rows = (which: string): VisionRow[] =>
    this.#all(which).map(({ row }) => row);
  #all(which: string) {
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM boards WHERE ${which}`)
      .all() as BoardRow[];
    return rows.map(({ content, created_at: _, ...row }) => {
      let words = '';
      try {
        words = wordsOf(readBoard(content));
      } catch {
        // One that can't be read is in the list all the same.
      }
      return { row: { ...row, line: lineOf(words) }, title: row.title, words };
    });
  }

  read(id: string): BoardRow | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM boards WHERE id = ?`)
      .get(id);
    return (row as BoardRow | undefined) ?? null;
  }

  /** The same ID again adds nothing, and what is there stays as it is. */
  add(id: string, given: BoardFields): BoardRow {
    const title = titleOf(given.title);
    const board = boardOf(given.content);
    return this.#write((at) => {
      const before = this.read(id);
      if (before?.deleted_at) throw new NotAllowed('id', 'in the trash');
      if (before) return before;
      this.db
        .prepare(
          'INSERT INTO boards (id, title, content, created_at, changed_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(id, title, writeBoard(board), at, at);
      this.#uses(id, board);
      return this.read(id) as BoardRow;
    });
  }

  /** Refused if somebody has changed it since this state was read. */
  change(id: string, given: Partial<BoardFields>, seen: number): BoardRow {
    const title = given.title === undefined ? null : titleOf(given.title);
    const board = given.content === undefined ? null : boardOf(given.content);
    return this.#write((at) => {
      const before = this.#here(id);
      if (before.changed_at !== seen) throw new Changed();
      this.db
        .prepare(
          'UPDATE boards SET title = ?, content = ?, changed_at = ? WHERE id = ?'
        )
        .run(
          title ?? before.title,
          board ? writeBoard(board) : before.content,
          // Always another number, also when the clock was turned back.
          Math.max(at, before.changed_at + 1),
          id
        );
      if (board) this.#uses(id, board);
      return this.read(id) as BoardRow;
    });
  }

  remove(id: string): void {
    this.#write((at) => {
      this.#here(id);
      this.db
        .prepare(
          'UPDATE boards SET deleted_at = ?, deleted_on = ? WHERE id = ?'
        )
        .run(at, this.#daysUsed(), id);
    });
  }
  bringBack(id: string): void {
    this.#write(() => {
      if (!this.read(id)) throw new NotAllowed('id', 'gone');
      this.db
        .prepare(
          'UPDATE boards SET deleted_at = NULL, deleted_on = NULL WHERE id = ?'
        )
        .run(id);
    });
  }
  /** For good, with the photos that only this board had. Only from the trash. */
  erase(id: string): void {
    this.#write(() => {
      if (!this.read(id)?.deleted_at) throw new NotAllowed('id', 'not deleted');
      // Its page is closed, and with it the steps to undo.
      this.#had.delete(id);
      this.db.prepare('DELETE FROM boards WHERE id = ?').run(id);
    });
  }

  /** Keeps a photo and gives its ID. The same photo is kept only once. */
  addPhoto(given: Uint8Array): { id: string; width: number; height: number } {
    let photo: ReturnType<typeof cleanWebp>;
    try {
      photo = cleanWebp(given);
    } catch (error) {
      if (!(error instanceof BadPhoto)) throw error;
      throw new NotAllowed('photo', error.message);
    }
    const { bytes, width, height } = photo;
    const id = copyId('photo', bytes.toString('base64'));
    this.#new.add(id);
    return this.#write((at) => {
      this.db
        .prepare(
          `INSERT INTO photos (id, width, height, bytes, created_at)
           VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`
        )
        .run(id, width, height, bytes, at);
      return { id, width, height };
    });
  }
  photos(ids: readonly string[]): { id: string; data: string }[] {
    const read = this.db
      .prepare('SELECT bytes FROM photos WHERE id = ?')
      .pluck();
    return ids.flatMap((id) => {
      const bytes = read.get(id) as Buffer | undefined;
      return bytes ? [{ id, data: bytes.toString('base64') }] : [];
    });
  }

  #here(id: string): BoardRow {
    const row = this.read(id);
    if (!row || row.deleted_at !== null) throw new NotAllowed('id', 'gone');
    return row;
  }

  #uses(id: string, board: Board): void {
    const photos = photosOf(board);
    const isThere = this.db.prepare('SELECT 1 FROM photos WHERE id = ?');
    if (!photos.every((photo) => isThere.get(photo)))
      throw new NotAllowed('photo', 'not here');
    const had = this.#had.get(id) ?? new Set();
    this.#had.set(id, had);
    const before = this.db
      .prepare('SELECT photo FROM board_photos WHERE board = ?')
      .pluck()
      .all(id) as string[];
    for (const photo of [...before, ...photos]) had.add(photo);
    for (const photo of photos) this.#new.delete(photo);
    this.db.prepare('DELETE FROM board_photos WHERE board = ?').run(id);
    const use = this.db.prepare('INSERT INTO board_photos VALUES (?, ?)');
    for (const photo of photos) use.run(id, photo);
  }

  #daysUsed = () =>
    this.db.prepare('SELECT count(*) FROM days').pluck().get() as number;

  /** One change, and with it what has waited long enough goes. */
  #write<T>(change: (at: number) => T): T {
    const now = this.#options.now();
    const copied = this.#dailyCopy(localDate(now));
    return this.db
      .transaction(() => {
        const at = now.getTime();
        this.db
          .prepare('INSERT INTO days VALUES (?) ON CONFLICT DO NOTHING')
          .run(localDate(now));
        // First, so a board that is brought back on its last day is not gone.
        const done = change(at);
        // Never without a copy from today: this deletes for good.
        if (copied) this.#expire();
        this.#sweep();
        this.#checkRoom();
        return done;
      })
      .immediate();
  }

  /** Boards go that were in the trash long enough, and their steps to undo. */
  #expire(): void {
    const gone = this.db
      .prepare('DELETE FROM boards WHERE deleted_on <= ? RETURNING id')
      .pluck()
      .all(this.#daysUsed() - TRASH_DAYS) as string[];
    for (const id of gone) this.#had.delete(id);
  }

  /** Photos go that no board has, in the trash neither, and no step to undo. */
  #sweep(): void {
    const unused = this.db
      .prepare(
        'SELECT id FROM photos WHERE id NOT IN (SELECT photo FROM board_photos)'
      )
      .pluck()
      .all() as string[];
    const erase = this.db.prepare('DELETE FROM photos WHERE id = ?');
    const steps = [this.#new, ...this.#had.values()];
    for (const id of unused)
      if (!steps.some((photos) => photos.has(id))) erase.run(id);
  }

  #checkRoom(): void {
    const { boards, content, photos } = this.db
      .prepare(
        `SELECT (SELECT count(*) FROM boards) AS boards,
           (SELECT coalesce(sum(octet_length(title) + octet_length(content)), 0) FROM boards) AS content,
           (SELECT coalesce(sum(octet_length(bytes)), 0) FROM photos) AS photos`
      )
      .get() as typeof ROOM;
    if (boards > ROOM.boards || content > ROOM.content || photos > ROOM.photos)
      throw new StoreFull('No room for more');
  }

  /**
   * The boards as they were before the first change of a day. A copy that fails
   * stops nobody from working; the next change tries again. True if today's copy
   * exists.
   */
  #dailyCopy(today: string): boolean {
    if (meta(this.db, 'copied_on') === today) return true;
    const count = Number(meta(this.db, 'daily_copies')) || 0;
    try {
      const kind = (count + 1) % WEEK === 0 ? 'weekly' : 'daily';
      if (!this.#options.copy(kind)) return false;
      this.db.transaction(() => {
        setMeta(this.db, 'copied_on', today);
        setMeta(this.db, 'daily_copies', count + 1);
      })();
      return true;
    } catch (error) {
      if (error instanceof StorageRefused) throw error;
      this.#options.copyFailed(error);
      return false;
    }
  }
}
