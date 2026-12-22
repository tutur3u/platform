import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ load: vi.fn(), queue: vi.fn() }));

vi.mock('./context', async (load) => ({
  ...(await load<typeof import('./context')>()),
  ensureInvitationSettings: vi.fn(async () => SETTINGS),
  listEventGuests: vi.fn(async () => [GUEST]),
  loadInvitationEvent: mocks.load,
  loadOrganizerIdentity: vi.fn(async () => ({
    userId: OWNER,
    email: 'owner@example.com',
    name: 'Owner',
  })),
}));
vi.mock('./delivery', async (load) => ({
  ...(await load<typeof import('./delivery')>()),
  dispatchInvitationDeliveries: vi.fn(async () => ({})),
  queueInvitationDeliveries: mocks.queue,
}));
vi.mock('./guest-visibility', async (load) => ({
  ...(await load<typeof import('./guest-visibility')>()),
  hidesMemberEmails: vi.fn(async () => false),
}));

import type { CalendarEventRow } from './context';
import { addEventGuests, notifyEventGuests, removeEventGuest } from './guests';

const WS = '00000000-0000-4000-8000-0000000000aa';
const EVENT = '00000000-0000-4000-8000-0000000000bb';
const OWNER = '00000000-0000-4000-8000-0000000000cc';
const STORED_TEXT = 'QUJD'.repeat(10);
const SETTINGS = {
  cancelled_at: null,
  guests_can_see_guest_list: true,
  ical_sequence: 1,
  ical_uid: 'uid@calendar.example',
  organizer_user_id: OWNER,
};
const GUEST = {
  id: '00000000-0000-4000-8000-0000000000dd',
  display_name: null,
  email: 'guest@example.com',
  is_optional: false,
  is_organizer: false,
  last_invited_sequence: 0,
  rsvp_status: 'pending',
  source: 'email',
  user_id: null,
};
const stored = {
  id: EVENT,
  ws_id: WS,
  provider: 'tuturuuu',
  title: STORED_TEXT,
  description: STORED_TEXT,
  location: STORED_TEXT,
  start_at: '2026-12-01T09:00:00.000Z',
  end_at: '2026-12-01T10:00:00.000Z',
  is_encrypted: true,
  scheduling_metadata: null,
} as unknown as CalendarEventRow;
const readable = {
  ...stored,
  title: 'Planning',
  description: 'Agenda',
  location: 'Room 1',
  is_encrypted: false,
};

type Decrypt = (event: CalendarEventRow) => Promise<CalendarEventRow>;
const unreadable: [string, Decrypt][] = [
  ['there is no key', async (event) => event],
  [
    'the key does not fit',
    async (event) => ({ ...event, is_encrypted: false }),
  ],
];

/** Accepts every call and records the tables that are written. */
function fakeAdmin() {
  const writes: string[] = [];
  const client = {
    schema: () => client,
    from(table: string) {
      const data = table === 'calendar_event_guests' ? GUEST : SETTINGS;
      const query: Record<string, unknown> = {
        maybeSingle: async () => ({ data, error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: [data], error: null }),
      };
      for (const name of ['select', 'eq', 'in', 'is'])
        query[name] = () => query;
      for (const name of ['insert', 'upsert', 'update', 'delete'])
        query[name] = () => {
          writes.push(`${name} ${table}`);
          return query;
        };
      return query;
    },
  };
  return { client: client as unknown as TypedSupabaseClient, writes };
}

function run(action: 'add' | 'remove' | 'update' | 'cancel', decrypt: Decrypt) {
  const { client, writes } = fakeAdmin();
  const deps = {
    sbAdmin: client,
    send: vi.fn(),
    linkBase: 'https://calendar.example.invalid',
    locale: 'en' as const,
  };
  const scope = { wsId: WS, eventId: EVENT, actorUserId: OWNER, decrypt };
  const result: Promise<unknown> =
    action === 'add'
      ? addEventGuests(deps, {
          ...scope,
          body: {
            guests: [{ source: 'email', email: 'guest@example.com' }],
            notify: true,
          },
          emailPolicy: { hideMemberEmail: false, canViewPrivateInfo: true },
        })
      : action === 'remove'
        ? removeEventGuest(deps, { ...scope, guestId: GUEST.id, notify: true })
        : notifyEventGuests(deps, { ...scope, kind: action });
  return { result, writes };
}

const sentSnapshot = () => mocks.queue.mock.calls[0]?.[1].snapshot;

beforeEach(() => {
  mocks.load.mockReset().mockResolvedValue(stored);
  mocks.queue.mockReset().mockResolvedValue({
    queued: 1,
    suppressed: 0,
    throttled: 0,
    duplicates: 0,
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('mail about an encrypted event', () => {
  it.each(['add', 'remove', 'update', 'cancel'] as const)(
    'has readable text and is marked as encrypted on %s',
    async (action) => {
      await run(action, async () => readable).result;
      expect(sentSnapshot()).toMatchObject({
        title: 'Planning',
        description: 'Agenda',
        location: 'Room 1',
        encrypted: true,
      });
    }
  );

  it.each(
    unreadable.flatMap(([cause, decrypt]) =>
      (['add', 'update'] as const).map(
        (action) => [action, cause, decrypt] as const
      )
    )
  )('refuses %s before any write when %s', async (action, _cause, decrypt) => {
    const { result, writes } = run(action, decrypt);
    await expect(result).rejects.toMatchObject({
      status: 503,
      code: 'E2EE_KEY_UNAVAILABLE',
    });
    expect(mocks.queue).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it.each(
    unreadable.flatMap(([cause, decrypt]) =>
      (['remove', 'cancel'] as const).map(
        (action) => [action, cause, decrypt] as const
      )
    )
  )('sends %s without the text when %s', async (action, _cause, decrypt) => {
    await run(action, decrypt).result;
    expect(mocks.queue).toHaveBeenCalledOnce();
    expect(sentSnapshot()).toMatchObject({
      title: '',
      description: null,
      location: null,
      start: '2026-12-01T09:00:00.000Z',
    });
    expect(JSON.stringify(sentSnapshot())).not.toContain(STORED_TEXT);
  });

  it('still cancels when reading the text fails', async () => {
    const { result } = run('cancel', async () => {
      throw new Error('key lookup failed');
    });
    await result;
    expect(sentSnapshot()).toMatchObject({ title: '' });
  });
});

it('leaves the mark off for an event that is stored readable', async () => {
  mocks.load.mockResolvedValue(readable);
  await run('update', async (event) => event).result;
  expect(sentSnapshot()).toMatchObject({ title: 'Planning', encrypted: false });
});
