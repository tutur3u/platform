import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { ensurePrivateDir } from '../paths';
import { redactStoredText } from '../secrets/redact';
import type { Lens } from './history-types';
import { RAW_MAX_BYTES, RAW_MAX_ITEMS, RAW_MAX_TEXT, type InputStatus, type RawInput, type RawKind, type Review } from './raw-types';

const STATUS = `CASE coalesce(r.state, '')
  WHEN 'review' THEN 'review' WHEN 'accepted' THEN 'processed' WHEN 'discarded' THEN 'discarded'
  ELSE CASE WHEN x.text IS NULL AND x.error IS NOT NULL THEN 'needs-extract' ELSE 'raw' END END`;
const INPUT_COLUMNS = `
  i.id, i.collection_id AS collectionId, i.hash, i.kind, i.mime, i.title, i.origin, i.ts, i.lens,
  i.synthetic, b.bytes, x.error, ${STATUS} AS status`;
const INPUT_JOIN = `FROM raw_inputs i JOIN raw_blobs b ON b.hash = i.hash LEFT JOIN raw_extracts x ON x.raw_id = i.id
  LEFT JOIN raw_reviews r ON r.rowid = (SELECT rowid FROM raw_reviews WHERE raw_id = i.id ORDER BY rowid DESC LIMIT 1)`;

type RawRow = Omit<RawInput, 'lens' | 'synthetic'> & { lens: string; synthetic: number };
const value = (row: RawRow): RawInput => ({ ...row, lens: JSON.parse(row.lens), synthetic: Boolean(row.synthetic) });
const REVIEW_COLUMNS = `id, raw_id AS rawId, record_id AS recordId, state, data, fields, lens, score, model, usage, base_version AS baseVersion, ts`;
type ReviewRow = Omit<Review, 'data' | 'fields' | 'lens' | 'usage'> & { data: string; fields: string; lens: string; usage: string | null };
const review = (row: ReviewRow): Review => ({
  ...row, data: JSON.parse(row.data), fields: JSON.parse(row.fields), lens: JSON.parse(row.lens), usage: row.usage ? JSON.parse(row.usage) : undefined,
});

/** Longer than it takes to write the largest original. */
const WRITING = 60_000;

export class RawStore {
  readonly directory: string;
  private readonly db;

  constructor(home: string, private readonly store: Store) {
    this.directory = join(home, 'raw');
    this.db = store.db;
  }

  path(hash: string) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new LumenError('data_invalid');
    return join(this.directory, hash);
  }

  put(input: { collectionId: string; kind: RawKind; body: Uint8Array; mime: string; title: string; origin: string; lens: Lens; text?: string; error?: string }) {
    if (input.body.length < 1 || input.body.length > RAW_MAX_BYTES) throw new LumenError('data_size');
    this.store.getCollection(input.collectionId);
    const hash = createHash('sha256').update(input.body).digest('hex');
    const duplicate = this.db.query('SELECT id FROM raw_inputs WHERE collection_id = ? AND hash = ? ORDER BY rowid LIMIT 1')
      .get(input.collectionId, hash) as { id: string } | null;
    if (duplicate) {
      // The upload keeps its own date. Clearing old media goes by this one too, so a file just added again is not old.
      this.db.query('UPDATE raw_blobs SET created_at = ? WHERE hash = ?').run(Date.now(), hash);
      return { input: this.get(duplicate.id), duplicate: true };
    }
    const count = this.db.query('SELECT count(*) AS n FROM raw_inputs').get() as { n: number };
    if (count.n >= RAW_MAX_ITEMS) throw new LumenError('limit_reached');
    ensurePrivateDir(this.directory);
    const path = this.path(hash);
    if (!existsSync(path)) {
      const temporary = join(this.directory, `.${randomUUID()}.part`);
      try {
        writeFileSync(temporary, input.body, { mode: 0o600, flag: 'wx', flush: true });
        try { linkSync(temporary, path); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      } finally {
        rmSync(temporary, { force: true });
      }
    }
    const stats = lstatSync(path);
    if (!stats.isFile() || stats.size !== input.body.length) throw new LumenError('download_integrity');
    const id = randomUUID();
    const ts = Date.now();
    try {
      this.db.transaction(() => {
        this.db.query('INSERT OR IGNORE INTO raw_blobs VALUES (?, ?, ?)').run(hash, input.body.length, ts);
        this.db.query('INSERT INTO raw_inputs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, input.collectionId, hash, input.kind, input.mime, redactStoredText(input.title.slice(0, 200)),
            redactStoredText(input.origin.slice(0, 1_000)), ts, JSON.stringify(input.lens), Number(input.kind === 'synthetic'));
        this.extracted(id, input.text ?? null, input.error ?? null);
      })();
    } catch (error) {
      if (!this.db.query('SELECT 1 FROM raw_blobs WHERE hash = ?').get(hash)) rmSync(path, { force: true });
      throw error;
    }
    return { input: this.get(id), duplicate: false };
  }

  /** Takes back an original that was just put, unless something uses it by now. */
  discard(id: string) {
    this.db.transaction(() => {
      const row = this.db.query(`SELECT hash FROM raw_inputs WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM record_versions WHERE raw_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM raw_reviews WHERE raw_id = ?1)`).get(id) as { hash: string } | null;
      if (!row) return;
      this.db.query('DELETE FROM raw_inputs WHERE id = ?').run(id);
      const last = this.db.query('DELETE FROM raw_blobs WHERE hash = ?1 AND NOT EXISTS (SELECT 1 FROM raw_inputs WHERE hash = ?1)').run(row.hash).changes;
      // Inside, so nobody can put the same bytes again in between.
      if (last) rmSync(this.path(row.hash), { force: true });
    }).immediate();
  }

  /** Removes what an import that was killed left half written. A new one may be another process at work. */
  clearParts() {
    if (!existsSync(this.directory)) return;
    for (const name of readdirSync(this.directory)) {
      if (!/^\.[0-9a-f-]{36}\.part$/.test(name)) continue;
      const path = join(this.directory, name);
      const stats = lstatSync(path, { throwIfNoEntry: false });
      if (stats && Date.now() - stats.mtimeMs > WRITING) rmSync(path, { force: true });
    }
  }

  extracted(id: string, text: string | null, error: string | null) {
    this.db.query('INSERT OR REPLACE INTO raw_extracts VALUES (?, ?, ?, ?)')
      .run(id, text?.slice(0, RAW_MAX_TEXT) ?? null, error, Date.now());
  }

  list(collectionId: string | null, q: string, state: string | null, before?: number) {
    const terms = q.trim().toLowerCase().slice(0, 200);
    const scope = 'WHERE (? IS NULL OR i.collection_id = ?) AND (? = \'\' OR instr(lower(i.title), ?) OR instr(lower(i.origin), ?))';
    const values = [collectionId, collectionId, terms, terms, terms] as const;
    const rows = this.db.query(`
      SELECT ${INPUT_COLUMNS} ${INPUT_JOIN} ${scope} AND (? IS NULL OR ${STATUS} = ?) AND i.rowid < ?
      ORDER BY i.rowid DESC LIMIT 300`).all(...values, state, state, before ?? Number.MAX_SAFE_INTEGER) as RawRow[];
    const counts = this.db.query(`
      SELECT ${STATUS} AS status, count(*) AS n ${INPUT_JOIN} ${scope} GROUP BY status`).all(...values) as { status: InputStatus; n: number }[];
    return { items: rows.map(value), counts: Object.fromEntries(counts.map((row) => [row.status, row.n])) };
  }

  get(id: string) {
    const row = this.db.query(`SELECT ${INPUT_COLUMNS} ${INPUT_JOIN} WHERE i.id = ?`).get(id) as RawRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return value(row);
  }

  detail(id: string) {
    const input = this.get(id);
    const text = this.db.query('SELECT text FROM raw_extracts WHERE raw_id = ?').get(id) as { text: string | null } | null;
    const reviews = this.db.query(`SELECT ${REVIEW_COLUMNS} FROM raw_reviews WHERE raw_id = ? ORDER BY rowid DESC LIMIT 100`).all(id) as ReviewRow[];
    return { input, text: text?.text ?? null, reviews: reviews.map(review) };
  }

  review(id: string) {
    const row = this.db.query(`SELECT ${REVIEW_COLUMNS} FROM raw_reviews WHERE id = ?`).get(id) as ReviewRow | null;
    if (!row) throw new LumenError('not_found', 404);
    return review(row);
  }

  propose(value: Omit<Review, 'id' | 'state' | 'ts'>) {
    const id = randomUUID();
    this.db.query('INSERT INTO raw_reviews VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id, value.rawId, value.recordId, 'review', JSON.stringify(value.data), JSON.stringify(value.fields), JSON.stringify(value.lens),
      value.score, value.model, value.usage ? JSON.stringify(value.usage) : null, value.baseVersion, Date.now(),
    );
    return this.review(id);
  }

  finish(id: string, state: 'accepted' | 'discarded', recordId: string | null) {
    const result = this.db.query("UPDATE raw_reviews SET state = ?, record_id = ? WHERE id = ? AND state = 'review'").run(state, recordId, id);
    if (!result.changes) throw new LumenError('data_review_conflict', 409);
  }
}
