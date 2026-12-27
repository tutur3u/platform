import type { Database } from 'bun:sqlite';
import { beyondEnglish, likeText, plainText, sameText } from '../domain/same-text';

interface Named {
  id: string;
  collection_id: string;
  created_at: number;
  /** Its place in the file. */
  row: number;
  title: unknown;
  text: string | null;
}

/** Reading every title once costs about as much as looking up this many links in the file. */
const FEW = 8;
/** Between records made at the same moment, the file is read by collection, then in the order they were written. */
const before = (a: Named, b: Named) => a.created_at - b.created_at
  || (a.collection_id === b.collection_id ? a.row - b.row : a.collection_id < b.collection_id ? -1 : 1);

/**
 * Every title in memory, while many records are added in one transaction. It names the same record
 * as `LinkIndex.resolve` does from the file, where each [[link]] reads all records again.
 */
export class TitleLookup {
  private asked = 0;
  private titles?: Map<string, Named[]>;
  private readonly known = new Map<string, Named>();

  /** `title` is the SQL for the title of record `r` in collection `c`. */
  constructor(private readonly db: Database, private readonly title: string) {}

  /** Whether enough links were looked up for the titles to be worth reading. */
  ready() {
    return Boolean(this.titles) || ++this.asked > FEW;
  }

  /** Forgets the titles; the next link reads them again. For a record that was renamed or deleted. */
  forget() {
    this.titles = undefined;
    this.known.clear();
  }

  /** A record was written: a new one joins the others, and one with the title it had changes nothing. */
  wrote(id: string) {
    if (!this.titles) return;
    const old = this.known.get(id);
    for (const record of this.read(id)) {
      if (!old) this.add(record);
      else if (record.title !== old.title || record.text !== old.text || record.created_at !== old.created_at) this.forget();
    }
  }

  find(label: string, collectionId: string, self: string): string | null {
    if (!this.titles) {
      this.titles = new Map();
      for (const record of this.read()) this.add(record);
    }
    const same = this.titles.get(plainText(label)) ?? [];
    const english = !beyondEnglish(label);
    for (const own of [true, false]) {
      for (const record of same) {
        if ((record.collection_id === collectionId) !== own || record.id === self || !this.like(record.text!, label)) continue;
        const match = sameText(String(record.title), label);
        if (match) return record.id;
        // The file is asked for one record then, so a number written another way ends the search.
        if (english) return null;
      }
    }
    return null;
  }

  private read(id?: string) {
    return this.db.query(`
      SELECT r.id, r.collection_id, r.created_at, r.rowid AS row, ${this.title} AS title, CAST(${this.title} AS TEXT) AS text
      FROM records r JOIN collections c ON c.id = r.collection_id
      WHERE r.deleted = 0 AND c.deleted = 0 ${id === undefined ? '' : 'AND r.id = ?'}
      ORDER BY r.created_at, r.collection_id, r.rowid`).all(...(id === undefined ? [] : [id])) as Named[];
  }

  private add(record: Named) {
    this.known.set(record.id, record);
    if (record.text === null) return;
    const key = plainText(record.text);
    const same = this.titles!.get(key);
    if (!same) return void this.titles!.set(key, [record]);
    let at = same.length;
    while (at > 0 && before(record, same[at - 1]!) < 0) at--;
    same.splice(at, 0, record);
  }

  /** SQLite's comparison is stricter for a few letters, such as the Turkish dotted capital I. */
  private like(text: string, label: string) {
    if (!beyondEnglish(text) && !beyondEnglish(label)) return true;
    return (this.db.query("SELECT ? LIKE ? ESCAPE '\\' AS same").get(text, likeText(label)) as { same: number }).same === 1;
  }
}
