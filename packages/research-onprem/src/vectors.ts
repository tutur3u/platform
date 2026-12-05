import {
  sha256,
  type Vector,
  type VectorIndex,
  type VectorMatch,
} from '@tuturuuu/research-core';
import { numeric, withSchema, type SqlClient } from './sql';

/** Same dimension as the Cloudflare Vectorize index, so embeddings move between runtimes. */
export const embeddingDimensions = 1024;
export const vectorLimits = { batch: 100, topK: 50 } as const;

export function checkVector(values: readonly number[]): void {
  if (values.length !== embeddingDimensions || !values.every(Number.isFinite))
    throw new TypeError('Invalid vector');
}

export function checkBatch(vectors: readonly Vector[]): void {
  if (vectors.length > vectorLimits.batch)
    throw new RangeError('Vector batch exceeds Research limit');
  for (const vector of vectors) checkVector(vector.values);
}

export function checkTopK(topK: number): void {
  if (!Number.isSafeInteger(topK) || topK < 1 || topK > vectorLimits.topK)
    throw new RangeError('Invalid match count');
}

/** Per-project namespace, the same derivation as the Vectorize namespace. */
export function projectNamespace(projectId: string): Promise<string> {
  return sha256(projectId);
}

function vectorLiteral(values: readonly number[]): string {
  return `[${values.join(',')}]`;
}

/**
 * pgvector implementation of `VectorIndex` over
 * `research_vectors.embeddings` (migrations/vectors). Scores are cosine
 * similarity (1 - cosine distance), like Vectorize's cosine metric.
 */
export class PgVectorIndex implements VectorIndex {
  constructor(private readonly sql: SqlClient) {}

  async upsert(projectId: string, vectors: readonly Vector[]): Promise<void> {
    if (vectors.length === 0) return;
    checkBatch(vectors);
    const namespace = await projectNamespace(projectId);
    await withSchema(() =>
      this.sql.transaction(async (tx) => {
        for (const { id, values, documentId } of vectors)
          await tx.query(
            `INSERT INTO research_vectors.embeddings (namespace, id, document_id, embedding)
             VALUES ($1, $2, $3, $4::vector)
             ON CONFLICT (namespace, id) DO UPDATE
             SET document_id = excluded.document_id, embedding = excluded.embedding`,
            [namespace, id, documentId, vectorLiteral(values)]
          );
      })
    );
  }

  async search(
    projectId: string,
    values: readonly number[],
    topK: number
  ): Promise<VectorMatch[]> {
    checkTopK(topK);
    checkVector(values);
    const namespace = await projectNamespace(projectId);
    const { rows } = await withSchema(() =>
      this.sql.query<{ id: string; documentId: string; score: unknown }>(
        `SELECT id, document_id AS "documentId",
           1 - (embedding <=> $2::vector) AS score
         FROM research_vectors.embeddings
         WHERE namespace = $1
         ORDER BY embedding <=> $2::vector, id
         LIMIT $3`,
        [namespace, vectorLiteral(values), topK]
      )
    );
    return rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      score: numeric(row.score),
    }));
  }
}
