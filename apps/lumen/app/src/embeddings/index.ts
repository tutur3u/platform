import type { Database } from 'bun:sqlite';
import { isBirthday } from '../domain/birthday';
import type { Field, RecordData } from '../domain/fields';
import { isRepeat } from '../domain/repeat';
import type { CollectionKind } from '../domain/templates';
import { termSet } from '../mind/terms';
import type { EmbeddingConfig } from './provider';
import { cosine, embeddingText, readVector } from './vectors';

const LIVE = 'FROM records r JOIN collections c ON c.id = r.collection_id AND c.deleted = 0';
const CURRENT = 'e.record_version = r.updated_at AND e.collection_version = c.updated_at AND e.endpoint = ?';
const WITH_MODEL = `${LIVE} LEFT JOIN embeddings e ON e.record_id = r.id AND e.model = ?`;
const IN_SCOPE = 'r.deleted = 0 AND (? IS NULL OR r.collection_id = ?)';

/** The letters of each field that are compared. */
const TEXT = 500;

export interface CandidateRow {
  position: number;
  id: string;
  data: string;
  name: string;
  fields: string;
  recordVersion: number;
  collectionVersion: number;
  hash: string | null;
}

export interface PendingEmbedding {
  row: CandidateRow;
  hash: string;
  /** Set when the model has to read it. Without it the stored vector still fits. */
  text?: string;
  vector?: Float32Array;
}

interface Similarity {
  id: string;
  score: number;
}

export class EmbeddingIndex {
  private saves = 0;
  private common?: { key: string; parts: Map<string, Float32Array> };

  constructor(private readonly db: Database) {}

  counts(config?: Pick<EmbeddingConfig, 'endpoint' | 'model'>, collectionId: string | null = null) {
    return this.db.query(`
      SELECT count(*) AS total, count(CASE WHEN ${CURRENT} THEN 1 END) AS indexed, coalesce(max(r.rowid), 0) AS last
      ${WITH_MODEL} WHERE ${IN_SCOPE}
    `).get(config?.endpoint ?? '', config?.model ?? '', collectionId, collectionId) as { total: number; indexed: number; last: number };
  }

  /** Whether anything was ever indexed with this model at this address. */
  used(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>) {
    return this.db.query('SELECT 1 FROM embeddings WHERE model = ? AND endpoint = ? LIMIT 1').get(config.model, config.endpoint) !== null;
  }

  candidates(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, collectionId: string | null, after: number, last: number, limit: number) {
    return this.db.query(`
      SELECT r.rowid AS position, r.id, r.data, c.name, c.fields, r.updated_at AS recordVersion,
        c.updated_at AS collectionVersion, CASE WHEN e.endpoint = ? THEN e.hash END AS hash
      ${WITH_MODEL}
      WHERE ${IN_SCOPE} AND r.rowid > ? AND r.rowid <= ? AND NOT coalesce(${CURRENT}, 0)
      ORDER BY r.rowid LIMIT ?
    `).all(config.endpoint, config.model, collectionId, collectionId, after, last, config.endpoint, limit) as CandidateRow[];
  }

  save(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, pending: PendingEmbedding[]) {
    // A record or its schema may have changed during the provider call.
    const current = `
      SELECT r.id ${LIVE} WHERE r.id = ? AND r.deleted = 0 AND r.updated_at = ? AND c.updated_at = ?
    `;
    const upsert = this.db.query(`
      INSERT INTO embeddings (model, hash, vector, updated_at, endpoint, record_id, record_version, collection_version)
      SELECT ?, ?, ?, ?, ?, r.id, r.updated_at, c.updated_at
      ${LIVE} WHERE r.id = ? AND r.deleted = 0 AND r.updated_at = ? AND c.updated_at = ?
      ON CONFLICT(record_id, model) DO UPDATE SET hash = excluded.hash, vector = excluded.vector,
        updated_at = excluded.updated_at, endpoint = excluded.endpoint,
        record_version = excluded.record_version, collection_version = excluded.collection_version
    `);
    const confirm = this.db.query(`
      UPDATE embeddings SET record_version = ?, collection_version = ?
      WHERE model = ? AND endpoint = ? AND hash = ? AND record_id IN (${current})
    `);
    this.saves += 1;
    return this.db.transaction(() => {
      let indexed = 0;
      let skipped = 0;
      for (const { row, hash, vector } of pending) {
        const versions = [row.id, row.recordVersion, row.collectionVersion] as const;
        if (vector) {
          const result = upsert.run(config.model, hash, new Uint8Array(vector.buffer), Date.now(), config.endpoint, ...versions);
          indexed += result.changes;
          skipped += 1 - result.changes;
        } else {
          confirm.run(row.recordVersion, row.collectionVersion, config.model, config.endpoint, hash, ...versions);
          skipped += 1;
        }
      }
      return { indexed, skipped };
    })();
  }

  vector(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, id: string) {
    const row = this.db.query(`
      SELECT e.vector ${WITH_MODEL} WHERE r.id = ? AND r.deleted = 0 AND ${CURRENT}
    `).get(config.model, id, config.endpoint) as { vector: Uint8Array } | null;
    return row ? readVector(row.vector) : undefined;
  }

  similar(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, vector: Float32Array, limit: number, excluded: Set<string>, collectionId: string | null = null) {
    const scored: Similarity[] = [];
    for (const row of this.vectors(config, vector.byteLength, collectionId)) {
      if (excluded.has(row.id)) continue;
      const other = readVector(row.vector);
      const score = other && cosine(vector, other);
      if (score !== undefined) addScore(scored, row.id, score, limit);
    }
    return scored;
  }

  /**
   * What the records of each collection have in common. Every indexed text starts with its collection and field names, so
   * any two contacts look alike until this is taken away. Kept until more is indexed: one edit hardly moves an average.
   */
  private shared(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, bytes: number) {
    const key = JSON.stringify([config.endpoint, config.model, bytes, this.saves]);
    if (this.common?.key === key) return this.common.parts;
    const total = () => ({ sum: new Float64Array(bytes / 4), n: 0 });
    const all = total();
    const totals = new Map<string, typeof all>();
    for (const row of this.vectors(config, bytes)) {
      const vector = unit(readVector(row.vector));
      if (!vector) continue;
      let part = totals.get(row.collection);
      if (!part) totals.set(row.collection, part = total());
      for (const { sum } of [all, part]) for (let i = 0; i < vector.length; i += 1) sum[i]! += vector[i]!;
      all.n += 1;
      part.n += 1;
    }
    // The average of all records counts as one more record, so a collection of one or two still has something to compare.
    const parts = new Map([...totals].map(([id, { sum, n }]) => [id, Float32Array.from(sum, (value, i) => (value + all.sum[i]! / all.n) / (n + 1))]));
    this.common = { key, parts };
    return parts;
  }

  private vectors(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, bytes: number, collectionId: string | null = null) {
    return this.db.query(`
      SELECT r.id, r.collection_id AS collection, e.vector ${WITH_MODEL}
      WHERE ${IN_SCOPE} AND ${CURRENT} AND length(e.vector) = ? ORDER BY r.created_at DESC, r.rowid DESC
    `).iterate(config.model, collectionId, collectionId, config.endpoint, bytes) as Iterable<{ id: string; collection: string; vector: Uint8Array }>;
  }

  /** Records close in meaning to one, scored from -1 to 1 by what is left without the shared part. */
  alike(config: Pick<EmbeddingConfig, 'endpoint' | 'model'>, id: string, limit: number, excluded: Set<string>) {
    const scored: Similarity[] = [];
    const vector = this.vector(config, id);
    const own = unit(vector);
    if (!vector || !own) return scored;
    const shared = this.shared(config, vector.byteLength);
    const home = shared.get((this.db.query('SELECT collection_id AS id FROM records WHERE id = ?').get(id) as { id: string }).id);
    if (!home) return scored;
    const mine = minus(own, home);
    for (const row of this.vectors(config, vector.byteLength)) {
      const other = excluded.has(row.id) ? undefined : unit(readVector(row.vector));
      const part = shared.get(row.collection);
      const score = other && cosine(mine, part ? minus(other, part) : other);
      if (score !== undefined) addScore(scored, row.id, score, limit);
    }
    return scored;
  }

  /**
   * Records that share words with one, scored from 0 to 1. Only words that say what a text is about count,
   * and one that few records use counts more than one that many do.
   */
  lexical(id: string, limit: number, excluded: Set<string>) {
    const texts = new Map<string, Set<string>>();
    const used = new Map<string, number>();
    const collections = this.db.query('SELECT id, kind, fields FROM collections WHERE deleted = 0').all() as { id: string; kind: string; fields: string }[];
    for (const { fields: stored, ...collection } of collections) {
      const fields = JSON.parse(stored) as Field[];
      const rows = this.db.query(`
        SELECT r.id, (
          SELECT group_concat(substr(field.value, 1, ${TEXT}), ' ') FROM json_each(r.data) field
          WHERE field.type = 'text' AND field.key IN (SELECT value FROM json_each(?))
        ) AS text FROM records r WHERE r.collection_id = ? AND r.deleted = 0 ORDER BY r.created_at DESC, r.rowid DESC
      `).iterate(JSON.stringify(worded(collection, fields)), collection.id) as Iterable<{ id: string; text: string | null }>;
      for (const row of rows) {
        const words = termSet(row.text ?? '');
        texts.set(row.id, words);
        for (const word of words) used.set(word, (used.get(word) ?? 0) + 1);
      }
    }
    const weight = (word: string) => Math.log(1 + texts.size / used.get(word)!) ** 2;
    const size = (words: Set<string>) => Math.sqrt([...words].reduce((sum, word) => sum + weight(word), 0));
    const source = texts.get(id);
    const scored: Similarity[] = [];
    if (!source?.size) return scored;
    const own = size(source);
    for (const [other, words] of texts) {
      if (excluded.has(other)) continue;
      let shared = 0;
      for (const word of source) if (words.has(word)) shared += weight(word);
      if (shared) addScore(scored, other, shared / (own * size(words)), limit);
    }
    return scored;
  }
}

/** The fields that hold words. A link holds ids, and a repeat, a birthday and a time hold codes. */
const worded = (collection: { id: string; kind: string }, fields: Field[]) => fields.filter((field) =>
  (field.type === 'text' || field.type === 'longtext') && !isRepeat(collection, field)
  && !isBirthday({ kind: collection.kind as CollectionKind, fields }, field) && !/^(?:start|end)_time$/.test(field.key)).map(({ key }) => key);

export function candidateText(row: CandidateRow) {
  return embeddingText(row.name, JSON.parse(row.fields) as Field[], JSON.parse(row.data) as RecordData);
}

const minus = (vector: Float32Array, part: Float32Array) => vector.map((value, i) => value - part[i]!);

function unit(vector: Float32Array | undefined) {
  const size = vector && Math.hypot(...vector);
  return size && Number.isFinite(size) ? vector.map((value) => value / size) : undefined;
}

function addScore(scores: Similarity[], id: string, score: number, limit: number) {
  if (scores.length === limit && score <= scores[limit - 1]!.score) return;
  const index = scores.findIndex((item) => item.score < score);
  scores.splice(index === -1 ? scores.length : index, 0, { id, score });
  if (scores.length > limit) scores.pop();
}
