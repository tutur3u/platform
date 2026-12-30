import type { CalendarConnection } from '@tuturuuu/types';
import { describe, expect, it, vi } from 'vitest';
import {
  HIDDEN_CONNECTION_NAME,
  listVisibleConnections,
  listVisibleConnectionsForPage,
  nameFailures,
  readConnections,
  showConnection,
} from './calendar-visible-connections';

const connection = (id: string, account: string | null) =>
  ({
    access_role: 'owner',
    auth_token_id: account,
    calendar_id: `${id}@example.test`,
    calendar_name: `Name of ${id}`,
    color: '#123456',
    created_at: '2026-01-01T00:00:00Z',
    id,
    is_enabled: true,
    provider: 'google',
    sync_delete_enabled: true,
    sync_inbound_enabled: true,
    sync_outbound_enabled: false,
    updated_at: '2026-01-02T00:00:00Z',
    workspace_calendar_id: `calendar-of-${id}`,
    ws_id: 'ws',
  }) satisfies CalendarConnection;

const rows = [
  connection('own', 'my-account'),
  connection('theirs', 'their-account'),
  connection('unowned', null),
];
const [own, theirs, unowned] = rows as [
  CalendarConnection,
  CalendarConnection,
  CalendarConnection,
];
const member = {
  managesCalendar: false,
  ownAccountIds: new Set(['my-account']),
};
const manager = { ...member, managesCalendar: true };

type Answer = { data: unknown; error: unknown };

function database(answers: Partial<Record<string, Answer>> = {}) {
  const filters: string[] = [];
  const answer: Record<string, Answer> = {
    calendar_auth_tokens: { data: [{ id: 'my-account' }], error: null },
    calendar_connections: { data: rows, error: null },
    has_workspace_permission: { data: false, error: null },
    ...answers,
  };
  const rpc = vi.fn(async (name: string) => answer[name]);
  const from = (table: string) => {
    const query = Object.assign(Promise.resolve(answer[table]), {
      eq: (column: string, value: string) => {
        filters.push(`${table}.${column}=${value}`);
        return query;
      },
      order: () => query,
      select: () => query,
    });
    return query;
  };
  return {
    client: { from, rpc } as unknown as Parameters<
      typeof listVisibleConnections
    >[0],
    filters,
    rpc,
  };
}

const scope = { userId: 'user', wsId: 'ws' };

describe('what a person sees of a connection', () => {
  it.each([
    ['a member', member],
    ['someone with manage_calendar', manager],
  ])('shows %s their own connection in full', (_who, viewer) => {
    expect(showConnection(own, viewer)).toEqual({
      ...own,
      name_hidden: false,
      owner: 'you',
    });
  });

  it.each([
    ['colleague', theirs],
    ['nobody', unowned],
  ])('shows a member only what the calendar draws (%s)', (owner, row) => {
    expect(showConnection(row, member)).toEqual({
      auth_token_id: null,
      calendar_id: row.id,
      calendar_name: HIDDEN_CONNECTION_NAME,
      color: '#123456',
      id: row.id,
      is_enabled: true,
      name_hidden: true,
      owner,
      workspace_calendar_id: `calendar-of-${row.id}`,
      ws_id: 'ws',
    });
  });

  it('adds name, provider and calendar id for manage_calendar, never the account', () => {
    expect(showConnection(theirs, manager)).toEqual({
      auth_token_id: null,
      calendar_id: 'theirs@example.test',
      calendar_name: 'Name of theirs',
      color: '#123456',
      id: 'theirs',
      is_enabled: true,
      name_hidden: false,
      owner: 'colleague',
      provider: 'google',
      workspace_calendar_id: 'calendar-of-theirs',
      ws_id: 'ws',
    });
  });

  it('shows a connection without an account in full to who looks after it', () => {
    expect(showConnection(unowned, manager)).toEqual({
      ...unowned,
      name_hidden: false,
      owner: 'nobody',
    });
  });

  it('keeps a later column of a colleague on the server', () => {
    const later = { ...theirs, later_column: 'private' };
    expect(JSON.stringify(showConnection(later, manager))).not.toContain(
      'private'
    );
  });
});

describe('reading the connections of a workspace', () => {
  it('compares with the accounts of this person in this workspace', async () => {
    const { client, filters, rpc } = database();
    const visible = await listVisibleConnections(client, scope);

    expect(visible.map(({ id, owner }) => [id, owner])).toEqual([
      ['own', 'you'],
      ['theirs', 'colleague'],
      ['unowned', 'nobody'],
    ]);
    expect(filters.sort()).toEqual([
      'calendar_auth_tokens.user_id=user',
      'calendar_auth_tokens.ws_id=ws',
      'calendar_connections.ws_id=ws',
    ]);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('has_workspace_permission', {
      p_permission: 'manage_calendar',
      p_user_id: 'user',
      p_ws_id: 'ws',
    });
    expect(JSON.stringify(visible)).not.toMatch(
      /their-account|theirs@|Name of (theirs|unowned)|unowned@/
    );
  });

  it('counts anything but a plain yes as no permission', async () => {
    for (const data of [null, undefined, 'true', 1]) {
      const { client } = database({
        has_workspace_permission: { data, error: null },
      });
      const [, shown] = await listVisibleConnections(client, scope);
      expect(shown?.name_hidden).toBe(true);
    }
  });

  it('keeps every row for the server', async () => {
    const { client } = database();
    expect((await readConnections(client, scope)).rows).toEqual(rows);
  });

  it.each([
    'calendar_auth_tokens',
    'calendar_connections',
    'has_workspace_permission',
  ])('sends nothing when %s fails', async (name) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const error = { code: '57014' };
      const answers = { [name]: { data: null, error } };
      await expect(
        listVisibleConnections(database(answers).client, scope)
      ).rejects.toBe(error);
      await expect(
        listVisibleConnectionsForPage(database(answers).client, scope)
      ).resolves.toEqual([]);
    } finally {
      log.mockRestore();
    }
  });
});

it('names failing calendars only as far as the person sees them', () => {
  const failures = ['own', 'theirs', 'gone'].map((connectionId) => ({
    calendarName: `Name of ${connectionId}`,
    code: 'not_found',
    connectionId,
  }));
  const names = (viewer: typeof member) =>
    nameFailures(
      failures,
      rows.map((row) => showConnection(row, viewer))
    ).map(({ calendarName }) => calendarName);

  expect(names(member)).toEqual([
    'Name of own',
    HIDDEN_CONNECTION_NAME,
    HIDDEN_CONNECTION_NAME,
  ]);
  expect(names(manager)).toEqual([
    'Name of own',
    'Name of theirs',
    HIDDEN_CONNECTION_NAME,
  ]);
});
