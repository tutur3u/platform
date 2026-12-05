import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (dir: string) =>
  readdirSync(new URL(dir, import.meta.url))
    .filter((file) => file.endsWith('.sql'))
    .map((file) =>
      readFileSync(new URL(`${dir}/${file}`, import.meta.url), 'utf8')
    )
    .join('\n');
const tables = (sql: string) =>
  [...sql.matchAll(/CREATE TABLE (?:[a-z_]+\.)?([a-z_]+)/g)]
    .map((m) => m[1])
    .sort();

test('the on-prem schemas mirror every D1 control and project table', () => {
  const d1Control = tables(
    read('../../research-cloudflare/migrations/control')
  );
  const pgControl = tables(read('../migrations/control'));
  expect(pgControl).toEqual([...d1Control, 'pipeline_queue'].sort());
  expect(tables(read('../migrations/project'))).toEqual(
    tables(read('../../research-cloudflare/migrations/project'))
  );
});

test('the on-prem control schema admits only on-prem boundaries and keeps the fence triggers', () => {
  const sql = read('../migrations/control');
  expect(sql).toContain(
    "boundary text NOT NULL CHECK (boundary IN ('our-machines', 'client-machines'))"
  );
  expect(sql).not.toContain("'cloudflare-test'");
  for (const trigger of [
    'project_update_fence',
    'policy_update_fence',
    'policy_delete_fence',
    'shard_update_fence',
    'shard_delete_fence',
    'pipeline_reserve_budget',
    'policy_validate',
  ])
    expect(sql).toContain(`CREATE TRIGGER ${trigger}`);
  expect(sql).toContain(
    'deliveries integer NOT NULL DEFAULT 0 CHECK (deliveries BETWEEN 0 AND 2)'
  );
});

test('the pgvector schema matches the Vectorize dimension and cosine metric', () => {
  const sql = read('../migrations/vectors');
  expect(sql).toContain('embedding vector(1024) NOT NULL');
  expect(sql).toContain('USING hnsw (embedding vector_cosine_ops)');
  expect(sql).toContain("CHECK (namespace ~ '^[a-f0-9]{64}$')");
});
