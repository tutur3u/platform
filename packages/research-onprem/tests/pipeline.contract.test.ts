import { D1PipelineStore } from '@tuturuuu/research-cloudflare';
import { PostgresPipelineStore } from '../src';
import { pipelineContract } from './contracts/pipeline';
import { d1Fixture, seedD1Project } from './helpers/d1';
import { postgresFixture, seedPostgresProject } from './helpers/pglite';

function allowlist(
  models: readonly { modelId: string; hostId: string; kind: string }[]
) {
  return models.map(({ modelId, hostId, kind }) => ({
    modelId,
    host: { id: hostId, displayName: `Host ${hostId}`, kind: kind as never },
  }));
}

pipelineContract('Cloudflare D1', async () => {
  const { control } = d1Fixture();
  return {
    pipeline: new D1PipelineStore(control.binding),
    boundary: 'cloudflare-test',
    seed: async (models) =>
      seedD1Project(control, 'example', 'cloudflare-test', allowlist(models)),
    touchPolicy: async () => {
      control.sqlite
        .prepare(
          `UPDATE policies SET body = json_set(body, '$.embedAllowedApps', json('["web"]'))`
        )
        .run();
    },
    disableShard: async () => {
      control.sqlite
        .prepare('UPDATE project_shards SET writes_enabled = 0')
        .run();
    },
  };
});

for (const boundary of ['our-machines', 'client-machines'] as const) {
  pipelineContract(`on-prem Postgres (${boundary})`, async () => {
    const { sql } = await postgresFixture();
    return {
      pipeline: new PostgresPipelineStore(sql),
      boundary,
      seed: (models) =>
        seedPostgresProject(sql, 'example', boundary, allowlist(models)),
      touchPolicy: async () => {
        await sql.query(
          `UPDATE research_control.policies SET body = jsonb_set(body, '{embedAllowedApps}', '["web"]')`
        );
      },
      disableShard: async () => {
        await sql.query(
          'UPDATE research_control.project_shards SET writes_enabled = false'
        );
      },
    };
  });
}
