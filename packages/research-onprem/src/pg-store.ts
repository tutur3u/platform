import {
  assertResultScope,
  goldFromReview,
  immutableCollection,
  pageSize,
  type Collection,
  type EvidenceGraph,
  type GoldLabel,
  type PageQuery,
  type PipelineResultScope,
  type PipelineScore,
  type RecordPage,
  type ResearchRecords,
  type ReviewSubmission,
  type Store,
} from '@tuturuuu/research-core';
import {
  OnPremStorageUnavailable,
  controlSchema,
  jsonBody,
  shardSchema,
  withSchema,
  type SqlClient,
} from './sql';

const tables: Record<Collection, 'control' | 'project'> = {
  projects: 'control',
  policies: 'control',
  audit: 'control',
  documents: 'project',
  facts: 'project',
  entities: 'project',
  edges: 'project',
  reviews: 'project',
  gold: 'project',
  scores: 'project',
};

function recordKey(
  record: ResearchRecords[Collection]
): [projectId: string, id: string] {
  const projectId = 'projectId' in record ? record.projectId : record.id;
  return [projectId, 'id' in record ? record.id : projectId];
}

function write(
  sql: SqlClient,
  table: string,
  projectId: string,
  id: string,
  body: object,
  insert: boolean
) {
  return sql.query(
    `INSERT INTO ${table} (project_id, id, body) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (project_id, id) ${insert ? 'DO NOTHING' : 'DO UPDATE SET body = excluded.body'}`,
    [projectId, id, JSON.stringify(body)]
  );
}

/**
 * Postgres implementation of the research-core `Store`. Control records live
 * in `research_control`; each project's records live in its own shard schema,
 * named by `research_control.project_shards` (the on-prem counterpart of one
 * D1 database per project). Writes need `writes_enabled`.
 */
export class PostgresResearchStore implements Store {
  constructor(private readonly sql: SqlClient) {}

  private async shard(
    projectId: string,
    wantsWrite: boolean,
    sql: SqlClient = this.sql
  ): Promise<string> {
    const { rows } = await withSchema(() =>
      sql.query<{ shard: string; writes_enabled: boolean }>(
        `SELECT shard, writes_enabled FROM ${controlSchema}.project_shards WHERE project_id = $1`,
        [projectId]
      )
    );
    const row = rows[0];
    if (!row || (wantsWrite && row.writes_enabled !== true))
      throw new OnPremStorageUnavailable();
    return shardSchema(row.shard);
  }

  private async table(
    collection: Collection,
    projectId: string,
    wantsWrite = false,
    sql: SqlClient = this.sql
  ): Promise<string> {
    if (!Object.hasOwn(tables, collection))
      throw new TypeError('Unknown Research collection');
    const schema =
      tables[collection] === 'control'
        ? controlSchema
        : await this.shard(projectId, wantsWrite, sql);
    return `${schema}.${collection}`;
  }

  async get<K extends Collection>(
    collection: K,
    projectId: string,
    id: string
  ): Promise<ResearchRecords[K] | null> {
    const table = await this.table(collection, projectId);
    const { rows } = await withSchema(() =>
      this.sql.query<{ body: unknown }>(
        `SELECT body FROM ${table} WHERE project_id = $1 AND id = $2`,
        [projectId, id]
      )
    );
    return rows[0] ? jsonBody<ResearchRecords[K]>(rows[0].body) : null;
  }

  async list<K extends Collection>(
    collection: K,
    projectId: string,
    query?: PageQuery
  ): Promise<RecordPage<ResearchRecords[K]>> {
    const table = await this.table(collection, projectId);
    const limit = pageSize(query);
    const cursor = query?.after;
    // COLLATE "C" keeps the page order byte-wise, matching SQLite and D1.
    const { rows } = await withSchema(() =>
      cursor === undefined
        ? this.sql.query<{ id: string; body: unknown }>(
            `SELECT id, body FROM ${table} WHERE project_id = $1 ORDER BY id COLLATE "C" LIMIT $2`,
            [projectId, limit + 1]
          )
        : this.sql.query<{ id: string; body: unknown }>(
            `SELECT id, body FROM ${table} WHERE project_id = $1 AND id COLLATE "C" > $2 ORDER BY id COLLATE "C" LIMIT $3`,
            [projectId, cursor, limit + 1]
          )
    );
    return {
      items: rows
        .slice(0, limit)
        .map(({ body }) => jsonBody<ResearchRecords[K]>(body)),
      next: rows.length > limit ? rows[limit - 1]?.id : undefined,
    };
  }

  async put<K extends Collection>(
    collection: K,
    record: ResearchRecords[K]
  ): Promise<void> {
    if (immutableCollection(collection))
      throw new TypeError('Collection is append-only');
    const [projectId, id] = recordKey(record);
    const table = await this.table(collection, projectId, true);
    await withSchema(() =>
      write(this.sql, table, projectId, id, record, false)
    );
  }

  async insert<K extends Collection>(
    collection: K,
    records: readonly ResearchRecords[K][]
  ): Promise<void> {
    const first = records[0];
    if (!first) return;
    const [projectId] = recordKey(first);
    if (records.some((record) => recordKey(record)[0] !== projectId))
      throw new TypeError('Records must belong to one project');
    await withSchema(() =>
      this.sql.transaction(async (tx) => {
        const table = await this.table(collection, projectId, true, tx);
        for (const record of records)
          await write(tx, table, projectId, recordKey(record)[1], record, true);
      })
    );
  }

  async saveReview(submission: ReviewSubmission): Promise<GoldLabel> {
    const { projectId, id } = submission;
    return withSchema(() =>
      this.sql.transaction(async (tx) => {
        const schema = await this.shard(projectId, true, tx);
        const targets = submission.target.kind === 'edge' ? 'edges' : 'facts';
        const target = await tx.query<{ body: unknown }>(
          `SELECT body FROM ${schema}.${targets} WHERE project_id = $1 AND id = $2`,
          [projectId, submission.target.id]
        );
        if (!target.rows[0]) throw new TypeError('Review target unavailable');
        const provenance = jsonBody<ResearchRecords['edges' | 'facts']>(
          target.rows[0].body
        );
        const review = {
          ...submission,
          modelId: provenance.modelId,
          promptVersion: provenance.promptVersion,
        };
        const label = goldFromReview(review);
        await write(tx, `${schema}.reviews`, projectId, id, review, true);
        await write(tx, `${schema}.gold`, projectId, id, label, true);
        const read = await tx.query<{ body: unknown }>(
          `SELECT body FROM ${schema}.gold WHERE project_id = $1 AND id = $2`,
          [projectId, id]
        );
        if (!read.rows[0]) throw new OnPremStorageUnavailable();
        const stored = jsonBody<GoldLabel>(read.rows[0].body);
        if (
          stored.reviewerId !== submission.reviewerId ||
          stored.target.id !== submission.target.id ||
          stored.target.kind !== submission.target.kind ||
          JSON.stringify(stored.decision) !==
            JSON.stringify(submission.decision)
        )
          throw new TypeError('Review ID already used');
        return stored;
      })
    );
  }

  /**
   * Result rows and the score become visible in one transaction. Every row is
   * checked against the run's project and document first, so a mismatch
   * writes nothing.
   */
  async writePipelineResult(
    run: PipelineResultScope,
    score: PipelineScore,
    graph: EvidenceGraph
  ): Promise<void> {
    assertResultScope(run, score, graph);
    const { projectId } = run;
    await withSchema(() =>
      this.sql.transaction(async (tx) => {
        const schema = await this.shard(projectId, true, tx);
        for (const row of graph.entities)
          await write(tx, `${schema}.entities`, projectId, row.id, row, true);
        for (const row of graph.facts)
          await write(tx, `${schema}.facts`, projectId, row.id, row, true);
        for (const row of graph.edges)
          await write(tx, `${schema}.edges`, projectId, row.id, row, true);
        await write(tx, `${schema}.scores`, projectId, score.id, score, true);
      })
    );
  }
}
