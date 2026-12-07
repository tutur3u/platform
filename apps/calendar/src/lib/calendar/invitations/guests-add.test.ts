import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./context', async (load) => ({
  ...(await load<typeof import('./context')>()),
  loadInvitationEvent: vi.fn(async () => ({ id: EVENT, ws_id: WS })),
  assertNativeInvitationEvent: () => {},
  ensureInvitationSettings: vi.fn(async () => ({ organizer_user_id: OWNER })),
  loadOrganizerIdentity: vi.fn(async () => ({
    userId: OWNER,
    email: 'owner@example.com',
    name: 'Owner',
  })),
  listEventGuests: vi.fn(async () => []),
  buildInvitationSnapshot: vi.fn(() => ({})),
}));
vi.mock('./delivery', async (load) => ({
  ...(await load<typeof import('./delivery')>()),
  queueInvitationDeliveries: vi.fn(
    async (_deps: unknown, input: { recipients: unknown[] }) => ({
      queued: input.recipients.length,
      suppressed: 0,
      throttled: 0,
      duplicates: 0,
    })
  ),
  dispatchInvitationDeliveries: vi.fn(async () => ({})),
}));
vi.mock('./guest-visibility', async (load) => ({
  ...(await load<typeof import('./guest-visibility')>()),
  hidesMemberEmails: vi.fn(async () => true),
}));

import { addEventGuests, type GuestInput } from './guests';

const WS = '00000000-0000-4000-8000-0000000000aa';
const EVENT = '00000000-0000-4000-8000-0000000000bb';
const OWNER = '00000000-0000-4000-8000-0000000000cc';
const VICTIM = '00000000-0000-4000-8000-0000000000dd';
const HIDDEN = 'victim@example.com';

type Row = Record<string, unknown> & { email: string };

/** Guest rows keyed by address, with the event_id,email conflict rule. */
function fakeAdmin(existing: Row[] = []) {
  const rows = new Map(existing.map((row) => [row.email, row]));
  const upserted: Row[][] = [];
  const members = [
    {
      user_id: VICTIM,
      users: {
        display_name: 'Lan',
        user_private_details: { email: HIDDEN },
      },
    },
  ];
  const directory = {
    select: () => directory,
    eq: () => directory,
    in: async () => ({ data: members, error: null }),
  };
  const guests = {
    upsert(values: Row | Row[]) {
      const list = Array.isArray(values) ? values : [values];
      upserted.push(list);
      const fresh = list.filter((row) => !rows.has(row.email));
      for (const row of fresh)
        rows.set(row.email, { ...row, id: crypto.randomUUID() });
      const result = {
        data: fresh.map((row) => rows.get(row.email)),
        error: null,
      };
      return Object.assign(Promise.resolve(result), {
        select: async () => result,
      });
    },
  };
  const client = {
    from: () => directory,
    schema: () => ({
      from: (table: string) =>
        table === 'calendar_event_guests'
          ? guests
          : { insert: async () => ({ error: null }) },
    }),
  } as unknown as TypedSupabaseClient;
  return { client, upserted, rows };
}

const hidden = { hideMemberEmail: true, canViewPrivateInfo: true };

function add(
  client: TypedSupabaseClient,
  guests: GuestInput[],
  emailPolicy = hidden
) {
  return addEventGuests(
    {
      sbAdmin: client,
      send: vi.fn(),
      linkBase: 'https://calendar.example.invalid',
      locale: 'en',
    },
    {
      wsId: WS,
      eventId: EVENT,
      actorUserId: OWNER,
      body: { guests, notify: true },
      emailPolicy,
      decrypt: async (event) => event,
    }
  );
}

const member: GuestInput = { source: 'member', userId: VICTIM };
const typed = (email: string): GuestInput => ({ source: 'email', email });

describe('addEventGuests deduplication', () => {
  it('keeps the member row when a typed copy of its address follows', async () => {
    const { client, upserted } = fakeAdmin();
    await add(client, [member, typed(HIDDEN)]);
    const guestRows = upserted.at(-1) ?? [];
    expect(guestRows).toHaveLength(1);
    expect(guestRows[0]).toMatchObject({
      email: HIDDEN,
      source: 'member',
      user_id: VICTIM,
    });
  });
});

describe('addEventGuests under hidden addresses', () => {
  const outcome = (result: Awaited<ReturnType<typeof add>>) => ({
    added: (result as { addedCount?: number }).addedCount,
    delivery: result.delivery,
  });

  it('reports a typed match of a hidden member like any new address', async () => {
    const existing = [
      { email: HIDDEN, source: 'member', user_id: VICTIM, id: 'g1' },
    ];
    const hit = outcome(await add(fakeAdmin(existing).client, [typed(HIDDEN)]));
    const miss = outcome(
      await add(fakeAdmin(existing).client, [typed('guess@example.com')])
    );
    expect(hit).toEqual(miss);
    expect(miss).toEqual({
      added: 1,
      delivery: { queued: 1, suppressed: 0, throttled: 0, duplicates: 0 },
    });
  });

  it('reports a member plus a typed match like a member plus a new address', async () => {
    const hit = outcome(await add(fakeAdmin().client, [member, typed(HIDDEN)]));
    const miss = outcome(
      await add(fakeAdmin().client, [member, typed('guess@example.com')])
    );
    expect(hit).toEqual(miss);
    expect(hit.added).toBe(2);
  });

  it('reports a typed match of the organizer like any new address', async () => {
    const hit = outcome(
      await add(fakeAdmin().client, [typed('owner@example.com')])
    );
    const miss = outcome(
      await add(fakeAdmin().client, [typed('guess@example.com')])
    );
    expect(hit).toEqual(miss);
  });

  it('reports real counts to a caller who sees every address', async () => {
    const existing = [
      { email: 'typed@example.com', source: 'email', user_id: null, id: 'g1' },
    ];
    const result = outcome(
      await add(fakeAdmin(existing).client, [typed('typed@example.com')], {
        hideMemberEmail: false,
        canViewPrivateInfo: true,
      })
    );
    expect(result).toEqual({ added: 0, delivery: null });
  });
});
