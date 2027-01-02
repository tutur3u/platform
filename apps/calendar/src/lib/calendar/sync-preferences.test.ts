import { describe, expect, it } from 'vitest';
import type { CalendarSourceOption } from './source-resolver';
import {
  buildDefaultPreferenceSourceColumns,
  isCalendarImportSwitchedOff,
} from './sync-preferences';

describe('buildDefaultPreferenceSourceColumns', () => {
  it('uses the native primary calendar for a new preference row', () => {
    const options: CalendarSourceOption[] = [
      {
        id: 'tuturuuu:custom',
        provider: 'tuturuuu',
        workspaceCalendarId: 'custom',
        label: 'Custom',
        color: null,
        writable: true,
      },
      {
        id: 'tuturuuu:primary',
        provider: 'tuturuuu',
        workspaceCalendarId: 'primary',
        label: 'Primary',
        color: null,
        primary: true,
        writable: true,
      },
    ];

    expect(buildDefaultPreferenceSourceColumns(options)).toEqual({
      default_provider: 'tuturuuu',
      default_workspace_calendar_id: 'primary',
      default_calendar_connection_id: null,
    });
  });

  it('falls back to a writable provider calendar when native calendars are absent', () => {
    const options: CalendarSourceOption[] = [
      {
        id: 'google:connection',
        provider: 'google',
        connectionId: 'connection',
        workspaceCalendarId: null,
        externalCalendarId: 'provider-calendar',
        accessRole: 'writer',
        accountEmail: 'member@example.com',
        accountName: 'Member',
        label: 'Provider calendar',
        color: null,
        writable: true,
      },
    ];

    expect(buildDefaultPreferenceSourceColumns(options)).toEqual({
      default_provider: 'google',
      default_workspace_calendar_id: null,
      default_calendar_connection_id: 'connection',
    });
  });

  it('rejects creating an invalid source tuple', () => {
    expect(() => buildDefaultPreferenceSourceColumns([])).toThrow(
      'No writable calendar is available'
    );
  });
});

describe('isCalendarImportSwitchedOff', () => {
  const read = async (result: { data?: unknown; error?: unknown }) => {
    const scope: Record<string, string> = {};
    const query = {
      eq: (column: string, value: string) => {
        scope[column] = value;
        return query;
      },
      from: () => query,
      maybeSingle: async () => ({ data: null, error: null, ...result }),
      schema: () => query,
      select: () => query,
    };
    const off = await isCalendarImportSwitchedOff({
      sbAdmin: query as never,
      userId: 'user',
      wsId: 'workspace',
    });
    expect(scope).toEqual({ user_id: 'user', ws_id: 'workspace' });
    return off;
  };

  it('is on until the person switches it off', async () => {
    expect(await read({ data: null })).toBe(false);
    expect(await read({ data: { inbound_sync_enabled: null } })).toBe(false);
    expect(await read({ data: { inbound_sync_enabled: true } })).toBe(false);
    expect(await read({ data: { inbound_sync_enabled: false } })).toBe(true);
    expect(await read({ error: { code: '42703' } })).toBe(false);
  });

  it('does not guess when the setting cannot be read', async () => {
    await expect(read({ error: { code: '57014' } })).rejects.toEqual({
      code: '57014',
    });
  });
});
