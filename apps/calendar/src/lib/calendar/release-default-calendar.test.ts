import type { SupabaseClient } from '@tuturuuu/supabase';
import { describe, expect, it } from 'vitest';
import { releaseDefaultCalendar } from './release-default-calendar';

type Row = Record<string, unknown>;

function setup(rows: Record<string, Row[]>, failing?: string) {
  const updates: Array<{ table: string; values: Row; filters: unknown[] }> = [];
  const from = (table: string) => {
    const filters: unknown[] = [];
    const answer = {
      data: rows[table] ?? [],
      error: table === failing ? new Error(`${table} failed`) : null,
    };
    const methods = {
      select: (): unknown => query,
      order: (): unknown => query,
      update: (values: Row): unknown => {
        updates.push({ table, values, filters });
        return query;
      },
      eq: (column: string, value: unknown): unknown => {
        filters.push([column, value]);
        return query;
      },
      in: (column: string, value: unknown): unknown => {
        filters.push([column, value]);
        return query;
      },
    };
    const query: Promise<unknown> & typeof methods = Object.assign(
      Promise.resolve(answer),
      methods
    );
    return query;
  };
  const client = { from, schema: () => ({ from }) };
  const run = () =>
    releaseDefaultCalendar({
      sbAdmin: client as unknown as SupabaseClient,
      wsId: 'workspace',
      accountId: 'account',
    });
  return { run, updates };
}

const connections = [{ id: 'google-1' }, { id: 'google-2' }];
const calendars = [
  { id: 'other', calendar_type: 'custom' },
  { id: 'own', calendar_type: 'primary' },
];
const preferences = 'calendar_user_workspace_preferences';

describe('releaseDefaultCalendar', () => {
  it('moves only defaults of this workspace that point at the account', async () => {
    const { run, updates } = setup({
      calendar_connections: connections,
      workspace_calendars: calendars,
    });
    await run();
    expect(updates).toEqual([
      {
        table: preferences,
        values: {
          default_provider: 'tuturuuu',
          default_workspace_calendar_id: 'own',
          default_calendar_connection_id: null,
        },
        filters: [
          ['ws_id', 'workspace'],
          ['default_calendar_connection_id', ['google-1', 'google-2']],
        ],
      },
    ]);
  });

  it.each([
    ['the account has no calendars', { workspace_calendars: calendars }],
    ['the workspace has none to use', { calendar_connections: connections }],
  ])('changes nothing when %s', async (_label, rows) => {
    const { run, updates } = setup(rows);
    await run();
    expect(updates).toEqual([]);
  });

  it.each(['calendar_connections', 'workspace_calendars', preferences])(
    'reports a failure of %s',
    async (table) => {
      const { run } = setup(
        { calendar_connections: connections, workspace_calendars: calendars },
        table
      );
      await expect(run()).rejects.toThrow(`${table} failed`);
    }
  );
});
