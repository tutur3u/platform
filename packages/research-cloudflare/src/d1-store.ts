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
import { ResearchStorageUnavailable, withSchema } from './d1-base';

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
  db: D1Database,
  table: Collection,
  projectId: string,
  id: string,
  body: object,
  insert: boolean
): D1PreparedStatement {
  return db
    .prepare(`
    INSERT INTO ${table} (project_id, id, body) VALUES (?, ?, ?)
    ON CONFLICT ${insert ? 'DO NOTHING' : 'DO UPDATE SET body = excluded.body'}
  `)
    .bind(projectId, id, JSON.stringify(body));
}

export class D1ResearchStore implements Store {
  constructor(
    private readonly control: D1Database,
    private readonly shards: Readonly<Record<string, D1Database>>
  ) {}

  private async projectDb(
    projectId: string,
    wantsWrite: boolean
  ): Promise<D1Database> {
    const row = await withSchema(() =>
      this.control
        .prepare(`
      SELECT binding, writes_enabled FROM project_shards WHERE project_id = ?
    `)
        .bind(projectId)
        .first<{ binding: string; writes_enabled: number }>()
    );
    if (
      !row ||
      (wantsWrite && row.writes_enabled !== 1) ||
      !Object.hasOwn(this.shards, row.binding)
    ) {
      throw new ResearchStorageUnavailable();
    }
    const database = this.shards[row.binding];
    if (!database) throw new ResearchStorageUnavailable();
    return database;
  }

  private database(
    collection: Collection,
    projectId: string,
    wantsWrite = false
  ): Promise<D1Database> {
    if (!Object.hasOwn(tables, collection))
      throw new TypeError('Unknown Research collection');
    return tables[collection] === 'control'
      ? Promise.resolve(this.control)
      : this.projectDb(projectId, wantsWrite);
  }

  async get<K extends Collection>(
    collection: K,
    projectId: string,
    id: string
  ): Promise<ResearchRecords[K] | null> {
    const db = await this.database(collection, projectId);
    const row = await withSchema(() =>
      db
        .prepare(`
      SELECT body FROM ${collection} WHERE project_id = ? AND id = ?
    `)
        .bind(projectId, id)
        .first<{ body: string }>()
    );
    return row ? (JSON.parse(row.body) as ResearchRecords[K]) : null;
  }

  async list<K extends Collection>(
    collection: K,
    projectId: string,
    query?: PageQuery
  ): Promise<RecordPage<ResearchRecords[K]>> {
    const db = await this.database(collection, projectId);
    const limit = pageSize(query);
    const cursor = query?.after;
    const statement =
      cursor === undefined
        ? db
            .prepare(
              `SELECT id, body FROM ${collection} WHERE project_id = ? ORDER BY id LIMIT ?`
            )
            .bind(projectId, limit + 1)
        : db
            .prepare(
              `SELECT id, body FROM ${collection} WHERE project_id = ? AND id > ? ORDER BY id LIMIT ?`
            )
            .bind(projectId, cursor, limit + 1);
    const { results } = await withSchema(() =>
      statement.all<{ id: string; body: string }>()
    );
    return {
      items: results
        .slice(0, limit)
        .map(({ body }) => JSON.parse(body) as ResearchRecords[K]),
      next: results.length > limit ? results[limit - 1]?.id : undefined,
    };
  }

  async put<K extends Collection>(
    collection: K,
    record: ResearchRecords[K]
  ): Promise<void> {
    if (immutableCollection(collection))
      throw new TypeError('Collection is append-only');
    const [projectId, id] = recordKey(record);
    const db = await this.database(collection, projectId, true);
    await withSchema(() =>
      write(db, collection, projectId, id, record, false).run()
    );
  }

  async insert<K extends Collection>(
    collection: K,
    records: readonly ResearchRecords[K][]
  ): Promise<void> {
    const first = records[0];
    if (!first) return;
    const [projectId] = recordKey(first);
    if (records.some((record) => recordKey(record)[0] !== projectId)) {
      throw new TypeError('Records must belong to one project');
    }
    const db = await this.database(collection, projectId, true);
    await withSchema(() =>
      db.batch(
        records.map((record) =>
          write(db, collection, projectId, recordKey(record)[1], record, true)
        )
      )
    );
  }

  async saveReview(submission: ReviewSubmission): Promise<GoldLabel> {
    const { projectId, id } = submission;
    const db = await this.projectDb(projectId, true);
    const targets = submission.target.kind === 'edge' ? 'edges' : 'facts';
    const target = await withSchema(() =>
      db
        .prepare(`
      SELECT body FROM ${targets} WHERE project_id = ? AND id = ?
    `)
        .bind(projectId, submission.target.id)
        .first<{ body: string }>()
    );
    if (!target) throw new TypeError('Review target unavailable');
    const provenance = JSON.parse(target.body) as ResearchRecords[
      | 'edges'
      | 'facts'];
    const review = {
      ...submission,
      modelId: provenance.modelId,
      promptVersion: provenance.promptVersion,
    };
    const label = goldFromReview(review);
    const [, , read] = await withSchema(() =>
      db.batch<{ body: string }>([
        write(db, 'reviews', projectId, id, review, true),
        write(db, 'gold', projectId, id, label, true),
        db
          .prepare('SELECT body FROM gold WHERE project_id = ? AND id = ?')
          .bind(projectId, id),
      ])
    );
    const row = read?.results[0];
    if (!row) throw new ResearchStorageUnavailable();
    const stored = JSON.parse(row.body) as GoldLabel;
    if (
      stored.reviewerId !== submission.reviewerId ||
      stored.target.id !== submission.target.id ||
      stored.target.kind !== submission.target.kind ||
      JSON.stringify(stored.decision) !== JSON.stringify(submission.decision)
    ) {
      throw new TypeError('Review ID already used');
    }
    return stored;
  }

  /**
   * Result rows, evidence and score become visible in the same D1 transaction.
   * Every row is checked against the run's project first, so a mismatch
   * writes nothing.
   */
  async writePipelineResult(
    run: PipelineResultScope,
    score: PipelineScore,
    graph: EvidenceGraph
  ): Promise<void> {
    assertResultScope(run, score, graph);
    const { projectId } = run;
    const db = await this.projectDb(projectId, true);
    const statements = [
      ...graph.entities.map((row) =>
        write(db, 'entities', projectId, row.id, row, true)
      ),
      ...graph.facts.map((row) =>
        write(db, 'facts', projectId, row.id, row, true)
      ),
      ...graph.edges.map((row) =>
        write(db, 'edges', projectId, row.id, row, true)
      ),
      write(db, 'scores', projectId, score.id, score, true),
    ];
    await withSchema(() => db.batch(statements));
  }
}
