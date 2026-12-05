import { readdir, readFile } from 'node:fs/promises';
import { templateFiles, type Templates } from '../manifests';
import { shardSchema, type SqlClient } from '../sql';

const packageRoot = new URL('../../', import.meta.url);

async function migrationTexts(area: 'control' | 'project' | 'vectors') {
  const directory = new URL(`migrations/${area}/`, packageRoot);
  const files = (await readdir(directory))
    .filter((file) => file.endsWith('.sql'))
    .sort();
  return Promise.all(
    files.map(async (file) => ({
      file,
      sql: await readFile(new URL(file, directory), 'utf8'),
    }))
  );
}

/** Applies the control schema in one transaction. */
export async function applyControlMigrations(sql: SqlClient): Promise<void> {
  for (const { sql: text } of await migrationTexts('control'))
    await sql.transaction((tx) => tx.query(text));
}

/** Creates one project shard schema and applies the per-project tables inside it. */
export async function createProjectShard(
  sql: SqlClient,
  shard: string
): Promise<void> {
  const schema = shardSchema(shard);
  for (const { sql: text } of await migrationTexts('project'))
    await sql.transaction(async (tx) => {
      await tx.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await tx.query(`SET LOCAL search_path TO ${schema}`);
      await tx.query(text);
    });
}

/** Applies the pgvector schema; needs the `vector` extension on the server. */
export async function applyVectorMigrations(sql: SqlClient): Promise<void> {
  for (const { sql: text } of await migrationTexts('vectors'))
    await sql.transaction((tx) => tx.query(text));
}

/** Reads the service-manifest templates shipped with the package. */
export async function readTemplates(): Promise<Templates> {
  const entries = await Promise.all(
    templateFiles.map(
      async (name) =>
        [
          name,
          await readFile(new URL(`templates/${name}`, packageRoot), 'utf8'),
        ] as const
    )
  );
  return Object.fromEntries(entries) as Templates;
}
