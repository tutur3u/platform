import type {
  DataBoundary,
  ModelAllowlistEntry,
} from '@tuturuuu/research-core';
import { sqliteFixture } from '../../../research-cloudflare/tests/sqlite-fixture';

/** The Cloudflare adapters' D1 fixture (node:sqlite), seeded like the Postgres one. */
export function d1Fixture() {
  const control = sqliteFixture('control');
  const shard = sqliteFixture('project');
  return {
    control,
    shard,
    shards: { RESEARCH_PROJECT_EXAMPLE: shard.binding },
  };
}

export function seedD1Project(
  control: ReturnType<typeof sqliteFixture>,
  projectId: string,
  boundary: DataBoundary,
  allowedModels: readonly ModelAllowlistEntry[]
): void {
  control.sqlite
    .prepare('INSERT INTO projects (project_id, id, body) VALUES (?, ?, ?)')
    .run(
      projectId,
      projectId,
      JSON.stringify({
        id: projectId,
        workspaceId: 'ws',
        name: projectId,
        enabled: true,
        createdAt: 1,
      })
    );
  control.sqlite
    .prepare('INSERT INTO policies (project_id, id, body) VALUES (?, ?, ?)')
    .run(
      projectId,
      projectId,
      JSON.stringify({
        projectId,
        dataBoundary: boundary,
        allowedModels,
        embedAllowedApps: [],
      })
    );
  control.sqlite
    .prepare(
      'INSERT INTO project_shards (project_id, binding, writes_enabled) VALUES (?, ?, 1)'
    )
    .run(projectId, 'RESEARCH_PROJECT_EXAMPLE');
}

export { sqliteFixture };
