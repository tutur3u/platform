import { expect, test } from 'vitest';
import { postgresFixture, seedPostgresProject } from './helpers/pglite';

const entry = (modelId: string, kind: string) => ({
  modelId,
  host: { id: 'host-1', displayName: 'Host 1', kind: kind as never },
});

test('the allowlist admits only entries whose host kind is the one the boundary allows', async () => {
  const { sql } = await postgresFixture();
  await seedPostgresProject(sql, 'node', 'our-machines', [
    entry('llama-node', 'our-gpu-node'),
  ]);
  await seedPostgresProject(
    sql,
    'client',
    'client-machines',
    [entry('llama-client', 'client-machines')],
    'research_shard_client'
  );
  const { rows } = await sql.query<{ projectId: string; modelId: string }>(
    `SELECT project_id AS "projectId", model_id AS "modelId"
     FROM research_control.policy_model_allowlist ORDER BY project_id`,
    []
  );
  expect(rows).toEqual([
    { projectId: 'client', modelId: 'llama-client' },
    { projectId: 'node', modelId: 'llama-node' },
  ]);
  for (const [boundary, kind] of [
    ['our-machines', 'client-machines'],
    ['our-machines', 'gateway-routed-third-party'],
    ['client-machines', 'our-gpu-node'],
    ['client-machines', 'open'],
  ] as const)
    await expect(
      seedPostgresProject(sql, `bad-${kind}`, boundary, [entry('m', kind)])
    ).rejects.toThrow('requires a serving host');
});

test('only an on-prem boundary yields an active fence, and a policy change closes it', async () => {
  const { sql } = await postgresFixture();
  await seedPostgresProject(sql, 'node', 'our-machines', []);
  await seedPostgresProject(
    sql,
    'cloud',
    'cloudflare-test',
    [],
    'research_shard_cloud'
  );
  await sql.query(
    `UPDATE research_control.pipeline_fences SET enabled = true, remaining_runs = 5`,
    []
  );
  const active = async () =>
    (
      await sql.query<{ projectId: string }>(
        `SELECT project_id AS "projectId" FROM research_control.active_pipeline_fences`,
        []
      )
    ).rows.map((row) => row.projectId);
  expect(await active()).toEqual(['node']);
  await sql.query(
    `UPDATE research_control.policies
     SET body = jsonb_set(body, '{embedAllowedApps}', '["web"]'::jsonb)
     WHERE project_id = 'node'`,
    []
  );
  expect(await active()).toEqual([]);
  const { rows } = await sql.query<{ enabled: boolean; remaining: number }>(
    `SELECT enabled, remaining_runs AS remaining
     FROM research_control.pipeline_fences WHERE project_id = 'node'`,
    []
  );
  expect(rows).toEqual([{ enabled: false, remaining: 0 }]);
});
