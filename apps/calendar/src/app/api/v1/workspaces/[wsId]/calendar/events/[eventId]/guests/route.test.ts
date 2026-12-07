import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  isMeetingEvent: vi.fn(),
  addGuests: vi.fn(),
  rateLimit: vi.fn(),
  getInvitation: vi.fn(),
  updateSettings: vi.fn(),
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
  mocks.addGuests.mockResolvedValue({ added: [{}], delivery: 'queued' });
});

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
