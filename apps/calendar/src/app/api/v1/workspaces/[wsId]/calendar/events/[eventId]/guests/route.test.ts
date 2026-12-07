import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  isMeetingEvent: vi.fn(),
  addGuests: vi.fn(),
  rateLimit: vi.fn(),
  getInvitation: vi.fn(),
  updateSettings: vi.fn(),
  loadPolicy: vi.fn(),
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: mocks.authorize,
  isMeetingCalendarEvent: mocks.isMeetingEvent,
}));
vi.mock('@/lib/calendar/invitations/guests', async (original) => ({
  ...(await original<typeof import('@/lib/calendar/invitations/guests')>()),
  addEventGuests: mocks.addGuests,
  getEventInvitation: mocks.getInvitation,
  updateInvitationSettings: mocks.updateSettings,
}));
vi.mock('@/lib/calendar/invitations/route-support', async (original) => ({
  ...(await original<
    typeof import('@/lib/calendar/invitations/route-support')
  >()),
  invitationDeps: () => ({ syntheticDeps: true }),
  eventDecryptor: () => async (event: unknown) => event,
}));
vi.mock('@/lib/calendar/invitations/guest-visibility', async (original) => ({
  ...(await original<
    typeof import('@/lib/calendar/invitations/guest-visibility')
  >()),
  loadGuestEmailPolicy: mocks.loadPolicy,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: mocks.rateLimit }));

import { GET, PATCH, POST } from './route';

const RAW_WS = 'team-slug';
const WS = '00000000-0000-4000-8000-0000000000aa';
const EVENT = '00000000-0000-4000-8000-0000000000bb';
const ACTOR = '00000000-0000-4000-8000-0000000000cc';
const admin = { syntheticAdmin: true };
const params = () => ({
  params: Promise.resolve({ wsId: RAW_WS, eventId: EVENT }),
});

function post(
  body: unknown = { guests: [{ source: 'email', email: 'lan@example.com' }] }
) {
  const request = new Request('https://calendar.example.invalid/guests', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const json = vi.spyOn(request, 'json');
  return { request, json };
}

function access(viaMeet?: boolean) {
  return {
    sbAdmin: admin,
    userId: ACTOR,
    wsId: WS,
    ...(viaMeet === undefined ? {} : { viaMeet }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rateLimit.mockResolvedValue({ allowed: true });
  mocks.addGuests.mockResolvedValue({
    added: [{}],
    addedCount: 1,
    delivery: 'queued',
  });
  mocks.loadPolicy.mockResolvedValue(policy(false));
});

function policy(hideMemberEmail: boolean, canViewPrivateInfo = true) {
  return { hideMemberEmail, canViewPrivateInfo };
}

describe('POST guests from Meet', () => {
  it('refuses a non-meeting event before reading the body or the quota', async () => {
    mocks.authorize.mockResolvedValue(access(true));
    mocks.isMeetingEvent.mockResolvedValue(false);
    const { request, json } = post();
    const response = await POST(request, params());
    expect(response.status).toBe(403);
    expect(json).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.addGuests).not.toHaveBeenCalled();
  });

  it('invites to a meeting event in the resolved workspace', async () => {
    mocks.authorize.mockResolvedValue(access(true));
    mocks.isMeetingEvent.mockResolvedValue(true);
    const response = await POST(post().request, params());
    expect(response.status).toBe(201);
    expect(mocks.isMeetingEvent).toHaveBeenCalledWith(admin, WS, EVENT);
    expect(mocks.addGuests).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ wsId: WS, eventId: EVENT, actorUserId: ACTOR })
    );
  });

  it('fails closed when the meeting lookup throws', async () => {
    mocks.authorize.mockResolvedValue(access(true));
    mocks.isMeetingEvent.mockRejectedValue(new Error('unavailable'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await POST(post().request, params());
      expect(response.status).toBe(500);
      expect(mocks.addGuests).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('skips the meeting check for Calendar sessions', async () => {
    mocks.authorize.mockResolvedValue(access(false));
    const response = await POST(post().request, params());
    expect(response.status).toBe(201);
    expect(mocks.isMeetingEvent).not.toHaveBeenCalled();
  });
});

describe('Meet write admission per method', () => {
  it('opts only POST into Meet meeting writes', async () => {
    mocks.authorize.mockResolvedValue({
      error: NextResponse.json({}, { status: 401 }),
    });
    const request = () =>
      new Request('https://calendar.example.invalid/guests', {
        method: 'PATCH',
        body: '{}',
      });
    await POST(post().request, params());
    expect(mocks.authorize).toHaveBeenLastCalledWith(
      expect.any(Request),
      RAW_WS,
      { allowMeetMeetingWrite: true }
    );
    await GET(request(), params());
    expect(mocks.authorize).toHaveBeenLastCalledWith(
      expect.any(Request),
      RAW_WS
    );
    await PATCH(request(), params());
    expect(mocks.authorize).toHaveBeenLastCalledWith(
      expect.any(Request),
      RAW_WS
    );
  });
});

describe('hidden member emails', () => {
  const HIDDEN = 'hidden.member@example.com';
  const OWN = 'organizer@example.com';
  const TYPED = 'typed@example.com';
  const guestRow = (row: Record<string, unknown>) => ({
    id: crypto.randomUUID(),
    display_name: null,
    user_id: null,
    contact_id: null,
    is_organizer: false,
    is_optional: false,
    rsvp_status: 'pending',
    responded_at: null,
    last_invited_sequence: null,
    ...row,
  });
  const invitation = () => ({
    native: true,
    links: { meeting: null, task: null },
    settings: null,
    guests: [
      guestRow({
        email: OWN,
        user_id: ACTOR,
        source: 'member',
        is_organizer: true,
      }),
      guestRow({
        email: HIDDEN,
        user_id: '00000000-0000-4000-8000-0000000000dd',
        display_name: 'Lan',
        source: 'member',
      }),
      guestRow({ email: TYPED, source: 'email' }),
    ],
  });
  const get = () =>
    GET(new Request('https://calendar.example.invalid/guests'), params());

  it('never returns a hidden member address in the guest list', async () => {
    mocks.authorize.mockResolvedValue(access());
    mocks.getInvitation.mockResolvedValue(invitation());
    mocks.loadPolicy.mockResolvedValue(policy(true));
    const response = await get();
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(HIDDEN);
    expect(mocks.loadPolicy).toHaveBeenCalledWith(admin, WS, ACTOR);
    const { guests } = JSON.parse(text) as {
      guests: Array<{ email: string | null; displayName: string | null }>;
    };
    expect(guests.map((guest) => guest.email)).toEqual([OWN, null, TYPED]);
    expect(guests[1]?.displayName).toBe('Lan');
  });

  it('keeps member addresses when the workspace shows them', async () => {
    mocks.authorize.mockResolvedValue(access());
    mocks.getInvitation.mockResolvedValue(invitation());
    mocks.loadPolicy.mockResolvedValue(policy(false));
    const { guests } = (await (await get()).json()) as {
      guests: Array<{ email: string | null }>;
    };
    expect(guests.map((guest) => guest.email)).toEqual([OWN, HIDDEN, TYPED]);
  });

  it('redacts a contact guest for a viewer who may not see contact emails', async () => {
    const CONTACT = 'dan.contact@example.com';
    const withContact = () => {
      const value = invitation();
      value.guests.push(
        guestRow({
          email: CONTACT,
          source: 'contact',
          contact_id: '00000000-0000-4000-8000-0000000000ee',
          display_name: 'Dan',
        })
      );
      return value;
    };
    for (const [hide, canView] of [
      [true, true],
      [false, false],
      [true, false],
    ] as const) {
      mocks.authorize.mockResolvedValue(access());
      mocks.getInvitation.mockResolvedValue(withContact());
      mocks.loadPolicy.mockResolvedValue(policy(hide, canView));
      const text = await (await get()).text();
      expect(text).not.toContain(CONTACT);
      expect(text).toContain('Dan');
    }
    mocks.getInvitation.mockResolvedValue(withContact());
    mocks.loadPolicy.mockResolvedValue(policy(false, true));
    expect(await (await get()).text()).toContain(CONTACT);
  });

  it('fails closed when the email policy cannot be read', async () => {
    mocks.authorize.mockResolvedValue(access());
    mocks.getInvitation.mockResolvedValue(invitation());
    mocks.loadPolicy.mockRejectedValue(new Error('unavailable'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await get();
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain(HIDDEN);
    } finally {
      error.mockRestore();
    }
  });

  it("resolves an invite under the caller's own email policy", async () => {
    mocks.authorize.mockResolvedValue(access());
    mocks.loadPolicy.mockResolvedValue(policy(true, false));
    const response = await POST(post().request, params());
    expect(response.status).toBe(201);
    expect(mocks.loadPolicy).toHaveBeenCalledWith(admin, WS, ACTOR);
    expect(mocks.addGuests.mock.calls[0]?.[1]).toMatchObject({
      emailPolicy: policy(true, false),
    });
  });

  it('answers an invite with counts only, never the resolved addresses', async () => {
    mocks.authorize.mockResolvedValue(access(true));
    mocks.isMeetingEvent.mockResolvedValue(true);
    mocks.addGuests.mockResolvedValue({
      added: [guestRow({ email: HIDDEN, source: 'member' })],
      addedCount: 1,
      delivery: { queued: 1, suppressed: 0, throttled: 0, duplicates: 0 },
    });
    const response = await POST(
      post({
        guests: [
          { source: 'member', userId: '00000000-0000-4000-8000-0000000000dd' },
        ],
      }).request,
      params()
    );
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(text).not.toContain(HIDDEN);
    expect(JSON.parse(text)).toEqual({
      added: 1,
      delivery: { queued: 1, suppressed: 0, throttled: 0, duplicates: 0 },
    });
  });
});
