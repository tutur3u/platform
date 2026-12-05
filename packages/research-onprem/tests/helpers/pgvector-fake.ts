import type { SqlClient } from '../../src/sql';

/**
 * PGlite 0.5.11 ships no pgvector, so this fake interprets the two statement
 * shapes PgVectorIndex sends (upsert and cosine search) and records every
 * statement and parameter list for shape assertions. Cosine distance follows
 * pgvector's `<=>` (1 - cosine similarity).
 */
export function pgvectorFake() {
  const rows = new Map<
    string,
    { namespace: string; id: string; documentId: string; values: number[] }
  >();
  const statements: { text: string; params: readonly unknown[] }[] = [];
  const parse = (literal: unknown) => {
    if (typeof literal !== 'string' || !/^\[[-0-9.e,]*\]$/i.test(literal))
      throw new Error('invalid input syntax for type vector');
    const values = JSON.parse(literal) as number[];
    if (values.length !== 1024) throw new Error('expected 1024 dimensions');
    return values;
  };
  const distance = (a: number[], b: number[]) => {
    let dot = 0;
    let na = 0;
    let nb = 0;
    a.forEach((value, i) => {
      dot += value * (b[i] ?? 0);
      na += value * value;
      nb += (b[i] ?? 0) ** 2;
    });
    return 1 - dot / Math.sqrt(na * nb);
  };
  const client: SqlClient = {
    async query<Row>(text: string, params: readonly unknown[] = []) {
      const shape = text.replace(/\s+/g, ' ').trim();
      statements.push({ text: shape, params });
      if (shape.startsWith('INSERT INTO research_vectors.embeddings')) {
        const [namespace, id, documentId, literal] = params as string[];
        if (
          !shape.includes('$4::vector') ||
          !shape.includes('ON CONFLICT (namespace, id) DO UPDATE')
        )
          throw new Error('unexpected upsert shape');
        rows.set(`${namespace}:${id}`, {
          namespace: namespace!,
          id: id!,
          documentId: documentId!,
          values: parse(literal),
        });
        return { rows: [] };
      }
      if (
        shape.startsWith(
          'SELECT id, document_id AS "documentId", 1 - (embedding <=> $2::vector) AS score'
        )
      ) {
        if (
          !/WHERE namespace = \$1 ORDER BY embedding <=> \$2::vector, id LIMIT \$3$/.test(
            shape
          )
        )
          throw new Error('unexpected search shape');
        const [namespace, literal, limit] = params as [string, string, number];
        const query = parse(literal);
        const result = [...rows.values()]
          .filter((row) => row.namespace === namespace)
          .map((row) => ({
            id: row.id,
            documentId: row.documentId,
            d: distance(row.values, query),
          }))
          .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map(({ id, documentId, d }) => ({
            id,
            documentId,
            score: String(1 - d),
          }));
        return { rows: result as Row[] };
      }
      throw new Error(`unexpected statement: ${shape}`);
    },
    async transaction(work) {
      const snapshot = new Map(rows);
      try {
        return await work(client);
      } catch (error) {
        rows.clear();
        for (const [key, value] of snapshot) rows.set(key, value);
        throw error;
      }
    },
  };
  return { client, rows, statements };
}
