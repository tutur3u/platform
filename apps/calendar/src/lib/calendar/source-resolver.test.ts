import type { SupabaseClient } from '@tuturuuu/supabase';
import { describe, expect, it } from 'vitest';
import {
  getDefaultCalendarSource,
  resolveCalendarSource,
  resolveCalendarSourceForEvent,
} from './source-resolver';

function fixture() {
  const rows: Record<string, unknown[]> = {
    calendar_auth_tokens: [
      {
        id: 'token',
        user_id: 'actor',
        ws_id: 'workspace',
        provider: 'google',
        access_token: 'fixture',
        is_active: true,
      },
    ],
    calendar_connections: ['wrong', 'correct'].map((calendar, index) => ({
      id: calendar,
      ws_id: 'workspace',
      calendar_id: calendar,
      calendar_name: calendar,
      provider: 'google',
      workspace_calendar_id: 'local',
      auth_token_id: 'token',
      access_role: 'writer',
      is_enabled: true,
      created_at: String(index),
    })),
  };
  const client = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: () =>
          table === 'calendar_auth_tokens'
            ? Promise.resolve({ data: rows[table], error: null })
            : query,
        order: async () => ({ data: rows[table], error: null }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { sbAdmin: client, wsId: 'workspace', userId: 'actor' };
}
it('matches both local source and external calendar instead of the oldest shared source', async () => {
  const args = fixture();
  const source = await resolveCalendarSourceForEvent({
    ...args,
    event: {
      provider: 'google',
      source_calendar_id: 'local',
      external_calendar_id: 'correct',
    },
  });
  expect(source).toMatchObject({
    connectionId: 'correct',
    externalCalendarId: 'correct',
  });
});
it('does not resolve an external calendar from a different local source', async () => {
  await expect(
    resolveCalendarSourceForEvent({
      ...fixture(),
      event: {
        provider: 'google',
        source_calendar_id: 'foreign',
        external_calendar_id: 'correct',
      },
    })
  ).rejects.toThrow('unavailable');
});

describe('a stored default calendar', () => {
  type Row = Record<string, unknown>;
  const primary = { id: 'own', name: 'Own', calendar_type: 'primary' };
  const other = { id: 'other', name: 'Other', calendar_type: 'custom' };

  function withDefault({
    calendars = [other, primary],
    connections = [],
    preference,
    preferenceError = null,
  }: {
    calendars?: Row[];
    connections?: Row[];
    preference: Row | null;
    preferenceError?: Error | null;
  }) {
    const { sbAdmin, ...args } = fixture();
    const from = (table: string) => {
      const rows = table === 'workspace_calendars' ? calendars : connections;
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        // The calendars are ordered twice, the connections once.
        order: () => Object.assign(Promise.resolve(result(rows)), query),
        maybeSingle: async () => ({ data: preference, error: preferenceError }),
      };
      return table === 'calendar_auth_tokens' ? sbAdmin.from(table) : query;
    };
    const result = (data: Row[]) => ({ data, error: null });
    const client = { from, schema: () => ({ from }) };
    return { ...args, sbAdmin: client as unknown as SupabaseClient };
  }
  const google = (calendar: string) => ({
    default_provider: 'google',
    default_calendar_connection_id: calendar,
  });
  const connected = {
    id: 'google-1',
    calendar_id: 'a@example.com',
    calendar_name: 'Work',
    provider: 'google',
    auth_token_id: 'token',
    access_role: 'owner',
  };

  it('is shown when it can be used', async () => {
    const shown = await getDefaultCalendarSource(
      withDefault({ connections: [connected], preference: google('google-1') })
    );
    expect(shown.defaultSource.id).toBe('google:google-1');
    expect(shown).not.toHaveProperty('defaultUnavailable');
  });

  it.each([
    ['switched off or disconnected', { connections: [] }],
    ['read-only', { connections: [{ ...connected, access_role: 'reader' }] }],
  ])('shows our own calendar and all choices if it is %s', async (_, rows) => {
    const shown = await getDefaultCalendarSource(
      withDefault({ ...rows, preference: google('google-1') })
    );
    expect(shown.defaultSource).toMatchObject({
      id: 'tuturuuu:own',
      primary: true,
      writable: true,
    });
    expect(shown.defaultUnavailable).toBe(true);
    expect(shown.options.map(({ id }) => id)).toEqual([
      'tuturuuu:other',
      'tuturuuu:own',
    ]);
  });

  it('is still refused for a write that names no calendar', async () => {
    await expect(
      resolveCalendarSource(withDefault({ preference: google('google-1') }))
    ).rejects.toThrow('Selected calendar source is unavailable or read-only');
  });

  it('fails when we have no calendar of our own to show', async () => {
    await expect(
      getDefaultCalendarSource(
        withDefault({ calendars: [], preference: google('google-1') })
      )
    ).rejects.toThrow('unavailable');
  });

  it('does not hide a database failure behind our own calendar', async () => {
    await expect(
      getDefaultCalendarSource(
        withDefault({ preference: null, preferenceError: new Error('down') })
      )
    ).rejects.toThrow('down');
  });
});
