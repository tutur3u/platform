import type { Database } from 'bun:sqlite';
import type { Field, RecordData } from '../domain/fields';
import type { EmbeddingConfig } from './provider';
import { cosine, embeddingText, readVector } from './vectors';

const LIVE = 'FROM records r JOIN collections c ON c.id = r.collection_id AND c.deleted = 0';
const CURRENT = 'e.record_version = r.updated_at AND e.collection_version = c.updated_at AND e.endpoint = ?';
const WITH_MODEL = `${LIVE} LEFT JOIN embeddings e ON e.record_id = r.id AND e.model = ?`;
const IN_SCOPE = 'r.deleted = 0 AND (? IS NULL OR r.collection_id = ?)';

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
  vector?: Float32Array;
}

interface Similarity {
  id: string;
  score: number;
}

export class EmbeddingIndex {
  constructor(private readonly db: Database) {}

  counts(config?: Pick<EmbeddingConfig, 'endpoint' | 'model'>, collectionId: string | null = null) {
    return this.db.query(`
      SELECT count(*) AS total, count(CASE WHEN ${CURRENT} THEN 1 END) AS indexed, coalesce(max(r.rowid), 0) AS last
      ${WITH_MODEL} WHERE ${IN_SCOPE}
    `).get(config?.endpoint ?? '', config?.model ?? '', collectionId, collectionId) as { total: number; indexed: number; last: number };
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
    const rows = this.db.query(`
      SELECT r.id, e.vector ${WITH_MODEL}
      WHERE ${IN_SCOPE} AND ${CURRENT} AND length(e.vector) = ?
      ORDER BY r.created_at DESC, r.rowid DESC
    `).iterate(config.model, collectionId, collectionId, config.endpoint, vector.byteLength) as Iterable<
      { id: string; vector: Uint8Array }
    >;
    const scored: Similarity[] = [];
    for (const row of rows) {
      if (excluded.has(row.id)) continue;
      const other = readVector(row.vector);
      const score = other && cosine(vector, other);
      if (score !== undefined) addScore(scored, row.id, score, limit);
    }
    return scored;
  }

  lexical(data: RecordData, limit: number, excluded: Set<string>) {
    const query = words(Object.values(data).filter((value): value is string => typeof value === 'string')
      .map((value) => value.slice(0, 200)).join(' '));
    if (!query.size) return [];
    const terms = [...query];
    const rows = this.db.query(`
      SELECT r.id, substr((
        SELECT group_concat(substr(field.value, 1, 200), ' ') FROM json_each(r.data) field WHERE field.type = 'text'
      ), 1, 2000) AS text
      ${LIVE} WHERE r.deleted = 0 ORDER BY r.created_at DESC, r.rowid DESC
    `).iterate() as Iterable<{ id: string; text: string | null }>;
    const scored: Similarity[] = [];
    for (const row of rows) {
      if (excluded.has(row.id) || !row.text) continue;
      const candidate = words(row.text);
      const shared = terms.filter((word) => candidate.has(word)).length;
      if (shared) addScore(scored, row.id, shared / (query.size + candidate.size - shared), limit);
    }
    return scored;
  }
}

export function candidateText(row: CandidateRow) {
  return embeddingText(row.name, JSON.parse(row.fields) as Field[], JSON.parse(row.data) as RecordData);
}

function words(text: string) {
  return new Set(text.slice(0, 2_000).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);
}

function addScore(scores: Similarity[], id: string, score: number, limit: number) {
  if (scores.length === limit && score <= scores[limit - 1]!.score) return;
  const index = scores.findIndex((item) => item.score < score);
  scores.splice(index === -1 ? scores.length : index, 0, { id, score });
  if (scores.length > limit) scores.pop();
}
