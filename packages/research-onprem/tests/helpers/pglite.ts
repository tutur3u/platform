import { PGlite, type Transaction } from '@electric-sql/pglite';
import type {
  DataBoundary,
  ModelAllowlistEntry,
} from '@tuturuuu/research-core';
import { applyControlMigrations, createProjectShard } from '../../src/node';
import type { SqlClient } from '../../src/sql';

type Queryable = Pick<PGlite, 'query' | 'exec'> | Transaction;

/** Counts statements so operation-count tests can assert exact database work. */
export interface CountingClient extends SqlClient {
  statements: string[];
}

function wrap(
  db: Queryable,
  statements: string[],
  root?: PGlite
): CountingClient {
  return {
    statements,
    async query<Row>(text: string, params: readonly unknown[] = []) {
      statements.push(text.replace(/\s+/g, ' ').trim());
      if (params.length === 0) {
        const results = await db.exec(text);
        return { rows: (results.at(-1)?.rows ?? []) as Row[] };
      }
      const result = await db.query<Row>(text, [...params]);
      return { rows: result.rows };
    },
    async transaction<T>(work: (tx: SqlClient) => Promise<T>): Promise<T> {
      if (!root) return work(wrap(db, statements));
      return root.transaction((tx) => work(wrap(tx, statements)));
    },
  };
}

export function pgliteClient(db: PGlite): CountingClient {
  return wrap(db, [], db);
}

export const fixtureShard = 'research_shard_example';

export interface PostgresFixture {
  db: PGlite;
  sql: CountingClient;
}

/** A fresh in-process Postgres with the on-prem control schema and one project shard. */
export async function postgresFixture(
  options: { migrate?: boolean } = {}
): Promise<PostgresFixture> {
  const db = await PGlite.create();
  const sql = pgliteClient(db);
  if (options.migrate !== false) {
    await applyControlMigrations(sql);
    await createProjectShard(sql, fixtureShard);
  }
  sql.statements.length = 0;
  return { db, sql };
}

/** Registers a project, its policy and its shard (writes enabled). */
export async function seedPostgresProject(
  sql: SqlClient,
  projectId: string,
  boundary: DataBoundary,
  allowedModels: readonly ModelAllowlistEntry[],
  shard = fixtureShard
): Promise<void> {
  await sql.query(
    `INSERT INTO research_control.projects (project_id, id, body) VALUES ($1, $1, $2::jsonb)`,
    [
      projectId,
      JSON.stringify({
        id: projectId,
        workspaceId: 'ws',
        name: projectId,
        enabled: true,
        createdAt: 1,
      }),
    ]
  );
  await sql.query(
    `INSERT INTO research_control.policies (project_id, id, body) VALUES ($1, $1, $2::jsonb)`,
    [
      projectId,
      JSON.stringify({
        projectId,
        dataBoundary: boundary,
        allowedModels,
        embedAllowedApps: [],
      }),
    ]
  );
  await sql.query(
    `INSERT INTO research_control.project_shards (project_id, shard, writes_enabled) VALUES ($1, $2, true)`,
    [projectId, shard]
  );
}
