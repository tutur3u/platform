import { randomUUID } from 'node:crypto';
import type { Db } from '../this-mac/database.ts';
import {
  type Change,
  type Entry,
  type Fields,
  type Kind,
  PARTS,
  PROTOCOL,
  pick,
  type Refused,
  same,
} from './protocol.ts';

export const OUTBOX = `
  CREATE TABLE meta (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    protocol INTEGER NOT NULL,
    kind TEXT NOT NULL,
    entry TEXT NOT NULL,
    part TEXT NOT NULL,
    before TEXT,
    after TEXT NOT NULL,
    state TEXT NOT NULL CHECK
      (state IN ('waiting', 'sending', 'conflict', 'refused')),
    why TEXT,
    -- What the server had when it refused.
    theirs TEXT,
    at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX changes_by_entry ON changes (entry, seq);
  -- Saved by the server, and not yet confirmed by its list of receipts. The
  -- whole change stays until then, in case the server has lost it.
  CREATE TABLE sent (id TEXT PRIMARY KEY, change TEXT NOT NULL) STRICT;`;

const COLUMNS = `@seq, @id, @protocol, @kind, @entry, @part, @before, @after,
  @state, @why, @theirs, @at`;

export type Waiting = Change & {
  seq: number;
  state: 'waiting' | 'sending' | 'conflict' | 'refused';
  why: Refused | null;
  theirs: Fields | null;
  at: number;
};
type Row = Record<
  'id' | 'kind' | 'entry' | 'part' | 'after' | 'state',
  string
> &
  Record<'seq' | 'protocol' | 'at', number> &
  Record<'before' | 'why' | 'theirs', string | null>;

const read = (row: Row): Waiting =>
  ({
    ...row,
    before: row.before === null ? null : JSON.parse(row.before),
    after: JSON.parse(row.after),
    theirs: row.theirs === null ? null : JSON.parse(row.theirs),
  }) as Waiting;

/** Between two versions, or for a change that nobody takes: throw it away. */
export type Keep = 'mine' | 'theirs' | 'discard';

/** What a person did to one entry, as it was before and as it is now. */
export type Edit = {
  kind: Kind;
  entry: string;
  before: Fields | null;
  after: Fields;
  /** The whole entry as a page showed it, if it was open. */
  saw?: Fields | undefined;
};

/**
 * Changes that the server has not confirmed. They exist nowhere else, so
 * nothing here deletes one without its answer or the person's word.
 */
export class Outbox {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
    db.pragma('secure_delete = 1');
  }

  close(): void {
    this.#db.close();
  }

  all(): Waiting[] {
    return (
      this.#db.prepare('SELECT * FROM changes ORDER BY seq').all() as Row[]
    ).map(read);
  }

  of(entry: string): Waiting[] {
    return (
      this.#db
        .prepare('SELECT * FROM changes WHERE entry = ? ORDER BY seq')
        .all(entry) as Row[]
    ).map(read);
  }

  /** Nothing waits here, and the server has confirmed all that was sent. */
  isEmpty(): boolean {
    return (
      this.#db
        .prepare(
          `SELECT (SELECT count(*) FROM changes) + (SELECT count(*) FROM sent)`
        )
        .pluck()
        .get() === 0
    );
  }

  /** On the disk when this returns. The answer takes all of it back. */
  put(edits: Edit[], at: number): () => void {
    const entries = [...new Set(edits.map(({ entry }) => entry))];
    const marks = entries.map(() => '?').join();
    const old = this.#db
      .prepare(`SELECT * FROM changes WHERE entry IN (${marks})`)
      .all(...entries) as Row[];
    this.#db.transaction(() => {
      for (const edit of edits) this.#put(edit, at);
    })();
    return () =>
      this.#db.transaction(() => {
        this.#db
          .prepare(`DELETE FROM changes WHERE entry IN (${marks})`)
          .run(...entries);
        const add = this.#db.prepare(`INSERT INTO changes VALUES (${COLUMNS})`);
        for (const row of old) add.run(row);
      })();
  }

  #put({ kind, entry, before, after, saw: open }: Edit, at: number): void {
    if (!before) return this.#add(kind, entry, 'new', null, after, at);
    for (const [part, names] of Object.entries(PARTS[kind])) {
      if (names.every((name) => before[name] === after[name])) continue;
      const last = this.of(entry).findLast((one) => one.part === part);
      if (last && (last.state === 'conflict' || last.state === 'waiting')) {
        // Nobody has seen the earlier one yet, so the two are one change. The
        // list may be newer than that one, so a move goes to the end.
        if (part === 'list' && last.state === 'waiting') {
          this.#drop(last.seq);
          this.#add(kind, entry, part, last.before, pick(after, names), at);
          continue;
        }
        this.#db
          .prepare('UPDATE changes SET after = ?, at = ? WHERE seq = ?')
          .run(JSON.stringify(pick(after, names)), at, last.seq);
        continue;
      }
      // A deletion says all that the person saw, so no edit is lost by it.
      const saw =
        part === 'trash' && after.trash !== null
          ? { ...after, ...open, trash: before.trash }
          : pick(before, names);
      this.#add(kind, entry, part, saw, pick(after, names), at);
    }
  }

  #drop(seq: number): void {
    this.#db.prepare('DELETE FROM changes WHERE seq = ?').run(seq);
  }

  #add(
    kind: Kind,
    entry: string,
    part: string,
    before: Fields | null,
    after: Fields,
    at: number
  ): void {
    this.#db
      .prepare(
        `INSERT INTO changes (id, protocol, kind, entry, part, before, after,
          state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`
      )
      .run(
        randomUUID(),
        PROTOCOL,
        kind,
        entry,
        part,
        before && JSON.stringify(before),
        JSON.stringify(after),
        at
      );
  }

  /**
   * The next one that may go: the first of its entry, and of no entry or list
   * that waits for the person.
   */
  next(): Waiting | null {
    const stuck = new Set<unknown>();
    const all = this.all();
    // A list goes into the trash after its tasks, and not while one of them
    // needs the person. So no task is ever left behind in a deleted list.
    const going = new Set<unknown>(
      all.flatMap(({ kind, part, after }) =>
        kind === 'task' && part === 'trash' && after.trash !== null
          ? [after.trash]
          : []
      )
    );
    for (const one of all) {
      const isStuck =
        stuck.has(one.entry) ||
        stuck.has(one.after.list) ||
        (one.kind === 'list' &&
          one.part === 'trash' &&
          going.has(one.after.trash)) ||
        one.state === 'conflict' ||
        one.state === 'refused' ||
        // A newer app of this channel wrote it, and only that one sends it.
        one.protocol !== PROTOCOL;
      if (!isStuck) return one;
      stuck.add(one.entry);
    }
    return null;
  }

  /** On the disk before it leaves: from now on it may be saved over there. */
  sending({ seq }: Waiting): void {
    this.#db
      .prepare(`UPDATE changes SET state = 'sending' WHERE seq = ?`)
      .run(seq);
  }

  saved({ seq, id }: Waiting): void {
    this.#db.transaction(() => {
      const row = this.#db
        .prepare('SELECT * FROM changes WHERE seq = ?')
        .get(seq) as Row;
      this.#drop(seq);
      this.#db
        .prepare('INSERT OR IGNORE INTO sent VALUES (?, ?)')
        .run(id, JSON.stringify(row));
    })();
  }

  /**
   * The server said "saved" and has no receipt. It goes out again under the
   * same ID, or waits for the person if it may not.
   */
  again(ids: string[], why: Refused | null): void {
    this.#db.transaction(() => {
      for (const id of ids) {
        const text = this.#db
          .prepare('SELECT change FROM sent WHERE id = ?')
          .pluck()
          .get(id) as string | undefined;
        if (text === undefined) continue;
        this.#db.prepare(`INSERT INTO changes VALUES (${COLUMNS})`).run({
          ...(JSON.parse(text) as Row),
          state: why ? 'refused' : 'sending',
          why,
        });
        this.#db.prepare('DELETE FROM sent WHERE id = ?').run(id);
      }
    })();
  }

  /** What was typed after it in the same place belongs to the same choice. */
  conflict(one: Waiting, theirs: Entry): void {
    this.#db.transaction(() => {
      const later = this.of(one.entry).filter(
        ({ seq, part }) => seq > one.seq && part === one.part
      );
      const { after } = later.at(-1) ?? one;
      this.#db
        .prepare(
          `UPDATE changes SET state = 'conflict', theirs = ?, after = ?
           WHERE seq = ?`
        )
        .run(JSON.stringify(theirs.value), JSON.stringify(after), one.seq);
      for (const { seq } of later) this.#drop(seq);
    })();
  }

  refused(one: Pick<Waiting, 'seq'>, why: Refused): void {
    this.#db
      .prepare(`UPDATE changes SET state = 'refused', why = ? WHERE seq = ?`)
      .run(why, one.seq);
  }

  /** All of them in one step, so none is sent later by itself. */
  refuseAll(why: Refused): void {
    this.#db
      .prepare(`UPDATE changes SET state = 'refused', why = ?, theirs = NULL`)
      .run(why);
  }

  refusedWith(why: Refused): string[] {
    return this.#db
      .prepare(`SELECT id FROM changes WHERE state = 'refused' AND why = ?`)
      .pluck()
      .all(why) as string[];
  }

  /**
   * The person has chosen. "Mine" is a new change that looks at theirs.
   * `back`: what has to leave the trash first, or nobody would see it.
   */
  choose(id: string, keep: Keep, back: Entry[] = []): Waiting | null {
    const one = this.all().find((other) => other.id === id);
    if (one?.state !== (keep === 'discard' ? 'refused' : 'conflict'))
      return null;
    this.#db.transaction(() => {
      if (one.state === 'refused') {
        // An entry that was never there takes along what was built on it. Of
        // any other, only this one change goes.
        if (one.part === 'new')
          this.#db
            .prepare('DELETE FROM changes WHERE entry = ?')
            .run(one.entry);
        else this.#drop(one.seq);
        return;
      }
      if (keep === 'theirs' || !one.theirs) {
        this.#drop(one.seq);
        return;
      }
      const names = PARTS[one.kind][one.part] ?? [];
      if (same(names, one.theirs, one.after) && one.part !== 'trash') {
        this.#drop(one.seq);
        return;
      }
      const saw =
        one.part === 'trash' && one.after.trash !== null
          ? one.theirs
          : pick(one.theirs, names);
      this.#drop(one.seq);
      for (const { kind, id: entry, value } of back) {
        const isOnItsWay = this.of(entry).some(({ part }) => part === 'trash');
        const { trash } = value;
        if (!isOnItsWay)
          this.#add(kind, entry, 'trash', { trash }, { trash: null }, one.at);
      }
      this.#add(one.kind, one.entry, one.part, saw, one.after, one.at);
    })();
    return one;
  }

  unconfirmed(): string[] {
    return this.#db.prepare('SELECT id FROM sent').pluck().all() as string[];
  }
  confirmed(ids: string[]): void {
    const gone = this.#db.prepare('DELETE FROM sent WHERE id = ?');
    const refused = this.#db.prepare(
      `DELETE FROM changes WHERE id = ? AND state = 'refused'`
    );
    this.#db.transaction(() => {
      for (const id of ids) {
        gone.run(id);
        refused.run(id);
      }
    })();
  }
}
