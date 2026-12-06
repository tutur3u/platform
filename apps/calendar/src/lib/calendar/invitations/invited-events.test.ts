import { describe, expect, it, vi } from 'vitest';
import {
  INVITED_EVENT_COLUMNS,
  invitationVisible,
  listInvitedEvents,
} from './invited-events';

const VIEWER = 'viewer';
const OWN_WS = 'ws-own';
const RANGE = {
  startAt: '2026-12-01T00:00:00.000Z',
  endAt: '2026-12-31T00:00:00.000Z',
};

const staff = (email: string, confirmed: string | null = '2026-01-01') => ({
  email,
  email_confirmed_at: confirmed,
  identities: [{ provider: 'email', identity_data: {} }],
});

type Tables = Record<string, unknown[]>;

/** Records filters per table and returns that table's rows. */
function fakeAdmin(tables: Tables) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'in', 'lt', 'gt', 'order']) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return chain;
      };
    }
    const result = { data: tables[table] ?? [], error: null };
    chain.limit = (...args: unknown[]) => {
      calls.push({ table, method: 'limit', args });
      return Promise.resolve(result);
    };
    chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
    return chain;
  };
  return {
    calls,
    client: {
      schema: () => ({ from: builder }),
      from: builder,
    } as never,
  };
}

function deps(tables: Tables, users: Record<string, unknown>) {
  const admin = fakeAdmin(tables);
  const decrypt = vi.fn(async (rows: { ws_id: string }[]) =>
    rows.map((row) => ({ ...row, title: `decrypted:${row.ws_id}` }))
  );
  return {
    admin,
    decrypt,
    deps: {
      sbAdmin: admin.client,
      getAuthUser: async (id: string) => (users[id] as never) ?? null,
      decrypt: decrypt as never,
    },
  };
}

describe('invitationVisible', () => {
  it.each([
    ['accepted', false, true],
    ['tentative', false, true],
    ['pending', true, true],
    ['pending', false, false],
    ['declined', true, false],
    ['declined', false, false],
  ] as const)('%s with trust=%s shows: %s', (rsvp, trusted, expected) => {
    expect(invitationVisible(rsvp, trusted)).toBe(expected);
  });
});

describe('listInvitedEvents', () => {
  const tables = (rsvp: string, organizer = 'organizer'): Tables => ({
    calendar_event_guests: [
      { event_id: 'e1', ws_id: 'ws-a', rsvp_status: rsvp },
    ],
    calendar_event_invitation_settings: [
      { event_id: 'e1', organizer_user_id: organizer, cancelled_at: null },
    ],
    workspace_calendar_events: [
      { id: 'e1', ws_id: 'ws-a', title: 'cipher', start_at: '', end_at: '' },
    ],
  });

  it('shows a pending invitation between verified Tuturuuu accounts', async () => {
    const {
      deps: d,
      admin,
      decrypt,
    } = deps(tables('pending'), {
      [VIEWER]: staff('viewer@tuturuuu.com'),
      organizer: staff('organizer@tuturuuu.com'),
    });
    const events = await listInvitedEvents(d, {
      viewerId: VIEWER,
      ownWsId: OWN_WS,
      ...RANGE,
    });
    expect(events).toEqual([
      expect.objectContaining({
        id: 'e1',
        title: 'decrypted:ws-a',
        locked: true,
      }),
    ]);
    expect(decrypt).toHaveBeenCalledWith(expect.any(Array), 'ws-a');
    expect(admin.calls).toContainEqual({
      table: 'calendar_event_guests',
      method: 'eq',
      args: ['email', 'viewer@tuturuuu.com'],
    });
    expect(admin.calls).toContainEqual({
      table: 'calendar_event_guests',
      method: 'neq',
      args: ['ws_id', OWN_WS],
    });
  });

  it('hides a pending invitation without default trust', async () => {
    const { deps: d } = deps(tables('pending'), {
      [VIEWER]: staff('viewer@example.com'),
      organizer: staff('organizer@tuturuuu.com'),
    });
    await expect(
      listInvitedEvents(d, { viewerId: VIEWER, ownWsId: OWN_WS, ...RANGE })
    ).resolves.toEqual([]);
  });

  it('ignores an organizer display name that claims staff', async () => {
    const { deps: d } = deps(tables('pending'), {
      [VIEWER]: staff('viewer@tuturuuu.com'),
      organizer: {
        ...staff('organizer@example.com'),
        user_metadata: { display_name: 'organizer@tuturuuu.com' },
      },
    });
    await expect(
      listInvitedEvents(d, { viewerId: VIEWER, ownWsId: OWN_WS, ...RANGE })
    ).resolves.toEqual([]);
  });

  it('shows an accepted invitation from anyone', async () => {
    const { deps: d } = deps(tables('accepted'), {
      [VIEWER]: staff('viewer@example.com'),
      organizer: staff('organizer@example.com'),
    });
    const events = await listInvitedEvents(d, {
      viewerId: VIEWER,
      ownWsId: OWN_WS,
      ...RANGE,
    });
    expect(events.map((event) => event.id)).toEqual(['e1']);
  });

  it('returns nothing for an unconfirmed viewer address', async () => {
    const { deps: d, admin } = deps(tables('accepted'), {
      [VIEWER]: staff('viewer@tuturuuu.com', null),
    });
    await expect(
      listInvitedEvents(d, { viewerId: VIEWER, ownWsId: OWN_WS, ...RANGE })
    ).resolves.toEqual([]);
    expect(admin.calls).toEqual([]);
  });

  it('skips cancelled invitations and ones the viewer organizes', async () => {
    const cancelled = tables('accepted');
    cancelled.calendar_event_invitation_settings = [
      { event_id: 'e1', organizer_user_id: 'organizer', cancelled_at: 'now' },
    ];
    const own = tables('accepted', VIEWER);
    for (const table of [cancelled, own]) {
      const { deps: d } = deps(table, {
        [VIEWER]: staff('viewer@tuturuuu.com'),
        organizer: staff('organizer@tuturuuu.com'),
      });
      await expect(
        listInvitedEvents(d, { viewerId: VIEWER, ownWsId: OWN_WS, ...RANGE })
      ).resolves.toEqual([]);
    }
  });

  it('keeps a pending invitation hidden when the organizer cannot be read', async () => {
    const { deps: d } = deps(tables('pending'), {
      [VIEWER]: staff('viewer@tuturuuu.com'),
    });
    await expect(
      listInvitedEvents(d, { viewerId: VIEWER, ownWsId: OWN_WS, ...RANGE })
    ).resolves.toEqual([]);
  });

  it('returns display fields only', async () => {
    const full = tables('accepted');
    full.workspace_calendar_events = [
      {
        id: 'e1',
        ws_id: 'ws-a',
        title: 'cipher',
        description: 'notes',
        location: 'Room 1',
        start_at: '2026-12-02T01:00:00.000Z',
        end_at: '2026-12-02T02:00:00.000Z',
        color: 'BLUE',
        is_encrypted: true,
        google_calendar_id: 'organizer@example.com',
        external_event_id: 'external',
        source_calendar_id: 'source',
        sync_error: 'detail',
        scheduling_metadata: { type: 'tuturuuu_meeting' },
        task_id: 'task',
        provider: 'google',
      },
    ];
    const { deps: d, admin } = deps(full, {
      [VIEWER]: staff('viewer@example.com'),
    });
    const [event] = await listInvitedEvents(d, {
      viewerId: VIEWER,
      ownWsId: OWN_WS,
      ...RANGE,
    });
    expect(Object.keys(event ?? {}).sort()).toEqual([
      'color',
      'description',
      'end_at',
      'id',
      'location',
      'locked',
      'start_at',
      'title',
      'ws_id',
    ]);
    expect(admin.calls).toContainEqual({
      table: 'workspace_calendar_events',
      method: 'select',
      args: [INVITED_EVENT_COLUMNS],
    });
    expect(INVITED_EVENT_COLUMNS).not.toMatch(
      /google|external|source|sync|scheduling|task|provider/
    );
  });
});
