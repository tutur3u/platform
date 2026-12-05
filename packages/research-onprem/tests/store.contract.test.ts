import { D1ResearchStore } from '@tuturuuu/research-cloudflare';
import { PostgresResearchStore } from '../src';
import { projectId, storeContract } from './contracts/store';
import { d1Fixture, seedD1Project, sqliteFixture } from './helpers/d1';
import { postgresFixture, seedPostgresProject } from './helpers/pglite';

storeContract('Cloudflare D1', async () => {
  const { control, shards } = d1Fixture();
  seedD1Project(control, projectId, 'cloudflare-test', []);
  return {
    store: new D1ResearchStore(control.binding, shards),
    disableWrites: async () => {
      control.sqlite
        .prepare('UPDATE project_shards SET writes_enabled = 0')
        .run();
    },
    unmigrated: async () => new D1ResearchStore(sqliteFixture().binding, {}),
  };
});

storeContract('on-prem Postgres', async () => {
  const { sql } = await postgresFixture();
  await seedPostgresProject(sql, projectId, 'our-machines', []);
  return {
    store: new PostgresResearchStore(sql),
    disableWrites: async () => {
      await sql.query(
        'UPDATE research_control.project_shards SET writes_enabled = false'
      );
    },
    unmigrated: async () =>
      new PostgresResearchStore(
        (await postgresFixture({ migrate: false })).sql
      ),
  };
});
