import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('./labs-readonly-inventory.sql', import.meta.url),
  'utf8'
);

const inventoryQuery =
  /^SELECT '([a-z_]+)' AS table_name, (.+) FROM (public|private)\.([a-z_]+)( WHERE handle IN \('worlds', 'mind', 'hive'\))?$/u;

const expectedTables = [
  [
    'private.mind_boards',
    'private.mind_nodes',
    'private.workspace_world_drafts',
    'public.hive_members',
    'public.hive_npc_memories',
    'public.hive_npc_runs',
    'public.hive_npcs',
    'public.hive_research_session_events',
    'public.hive_research_sessions',
    'public.hive_servers',
    'public.hive_workflow_runs',
    'public.hive_workflows',
    'public.hive_world_events',
    'public.hive_world_states',
    'public.workspaces',
  ],
  [
    'public.hive_access_requests',
    'public.hive_crdt_updates',
    'public.hive_crop_instances',
    'public.hive_inventory_items',
    'public.hive_ledger_entries',
    'public.hive_members',
    'public.hive_npc_memories',
    'public.hive_npc_needs',
    'public.hive_npc_runs',
    'public.hive_npc_wallets',
    'public.hive_npcs',
    'public.hive_research_session_events',
    'public.hive_research_sessions',
    'public.hive_schema_migrations',
    'public.hive_servers',
    'public.hive_simulation_ticks',
    'public.hive_trade_offers',
    'public.hive_warehouses',
    'public.hive_world_events',
    'public.hive_world_states',
  ],
];

const rowCount = 'pg_catalog.count(*) AS row_count';
const distinctMembers =
  'pg_catalog.count(DISTINCT user_id) AS distinct_member_count';
const distinctWorkspaces =
  'pg_catalog.count(DISTINCT ws_id) AS distinct_workspace_count';
const migrationVersion = 'pg_catalog.max(version) AS latest_migration_version';
const timestamp =
  /^pg_catalog\.max\(((?:created|updated|planted|watered|ready|harvested|started|finished)_at)\) AS latest_\1$/u;

describe('Labs read-only inventory', () => {
  it('uses only read-only transactions with aggregate and metadata output', () => {
    expect(source).not.toMatch(
      /\b(?:INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|COPY|GRANT|REVOKE)\b/iu
    );

    const sections = source.split(/^-- Section [AB] .*$/mu);
    expect(sections).toHaveLength(3);
    const preamble = sections.shift() ?? '';
    expect(preamble.replace(/^--.*$/gmu, '').trim()).toBe('');

    sections.forEach((section, index) => {
      const statements = section
        .replace(/^--.*$/gmu, '')
        .split(';')
        .map((statement) => statement.trim().replace(/\s+/gu, ' '))
        .filter(Boolean);
      expect(statements.splice(0, 2)).toEqual([
        'BEGIN',
        'SET TRANSACTION READ ONLY',
      ]);
      expect(statements.pop()).toBe('ROLLBACK');

      const tables = statements.map((statement) => {
        const [, label, projection = '', schema, table, where] =
          inventoryQuery.exec(statement) ?? [];
        expect(table, statement).toBeDefined();
        expect(label).toBe(table === 'workspaces' ? 'reserved_handles' : table);
        expect(Boolean(where)).toBe(table === 'workspaces');

        const columns = projection.split(', ');
        if (table === 'hive_schema_migrations') {
          expect(columns).toEqual([migrationVersion]);
        } else {
          expect(columns).toContain(rowCount);
          if (table === 'hive_members' && index === 0)
            expect(columns).toContain(distinctMembers);
          if (table === 'mind_boards')
            expect(columns).toContain(distinctWorkspaces);
          if (table?.startsWith('hive_'))
            expect(columns.some((column) => timestamp.test(column))).toBe(true);

          for (const column of columns) {
            expect(
              column === rowCount ||
                timestamp.test(column) ||
                (table === 'hive_members' &&
                  index === 0 &&
                  column === distinctMembers) ||
                (table === 'mind_boards' && column === distinctWorkspaces),
              column
            ).toBe(true);
          }
        }
        return `${schema}.${table}`;
      });

      expect(tables.sort()).toEqual(expectedTables[index]);
    });
  });
});
