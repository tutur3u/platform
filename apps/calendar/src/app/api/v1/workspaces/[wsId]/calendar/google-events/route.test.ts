// @vitest-environment node
import {
  createAppSessionToken,
  getAppSessionTokenFromRequest,
  verifyAppSessionRequest,
} from '@tuturuuu/auth/app-session';
import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  list: vi.fn(),
  membership: vi.fn(),
  permission: vi.fn(),
  signedIn: true,
}));

vi.mock('@/lib/calendar/google-add', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/calendar/google-add')>()),
  addGoogleEvent: mocks.add,
  listGoogleAddCalendars: mocks.list,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ admin: true }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.membership,
}));
// An app's token goes through the real check of its signature and audience.
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: async (
    request: Request,
    options: {
      allowAppSessionAuth: Parameters<typeof verifyAppSessionRequest>[1];
    }
  ) => {
    const supabase = { rpc: mocks.permission };
    if (getAppSessionTokenFromRequest(request)) {
      const session = verifyAppSessionRequest(
        request,
        options.allowAppSessionAuth
      );
      if (session.ok)
        return { ok: true, supabase, user: { id: session.claims.sub } };
    } else if (mocks.signedIn)
      return { ok: true, supabase, user: { id: 'website-person' } };
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  },
}));

import { GoogleAddError } from '@/lib/calendar/google-add';
import { GET, POST } from './route';

const SECRET = 'synthetic-google-add-test-secret';
const params = { params: Promise.resolve({ wsId: 'workspace' }) };
const event = {
  requestId: '4f0c1f0e-6f0f-4a57-9d0a-0d4b7a5f3c11',
  connectionId: '00000000-0000-4000-8000-0000000000c1',
  title: 'Design review',
  start_at: '2027-01-04T02:00:00Z',
  end_at: '2027-01-04T03:00:00Z',
};

function post(body: unknown, targetApp?: string) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (targetApp) {
    const { token } = createAppSessionToken(
      { targetApp, userId: 'app-person' },
      { secret: SECRET }
    );
    headers.set('cookie', `tuturuuu_app_session=${token}`);
  }
  return POST(
    new Request('https://calendar.example.invalid/google-events', {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    params
  );
}

beforeEach(() => {
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', SECRET);
  vi.stubEnv('CALENDAR_GOOGLE_ADD_FOR', 'everyone');
  mocks.signedIn = true;
  mocks.add.mockReset().mockResolvedValue({ event: { id: 'saved' } });
  mocks.list.mockReset().mockResolvedValue([{ connectionId: 'main' }]);
  mocks.membership.mockReset().mockResolvedValue({ ok: true });
  mocks.permission.mockReset().mockResolvedValue({ data: true, error: null });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('who may add an event to Google', () => {
  it.each([
    ['the website’s session', undefined, 'website-person'],
    ['a Calendar app token', 'calendar', 'app-person'],
  ])('accepts %s', async (_, targetApp, userId) => {
    const response = await post(event, targetApp);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ event: { id: 'saved' } });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.add).toHaveBeenCalledExactlyOnceWith({
      sbAdmin: { admin: true },
      wsId: 'workspace',
      userId,
      input: event,
    });
  });

  it('refuses the token of another app', async () => {
    expect((await post(event, 'meet')).status).toBe(401);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('refuses people who are signed out, not members or without the right', async () => {
    mocks.signedIn = false;
    expect((await post(event)).status).toBe(401);
    mocks.signedIn = true;
    mocks.membership.mockResolvedValueOnce({ ok: false });
    expect((await post(event)).status).toBe(403);
    mocks.permission.mockResolvedValueOnce({ data: false, error: null });
    expect((await post(event)).status).toBe(403);
    expect(mocks.add).not.toHaveBeenCalled();
  });
});

describe('who can use it already', () => {
  const list = () =>
    GET(new Request('https://calendar.example.invalid/google-events'), params);

  it.each([
    ['nothing is set', undefined],
    ['the setting is empty', ''],
    ['only somebody else is named', 'app-person'],
    ['a longer id is named', 'website-person-2'],
  ])('is closed when %s', async (_, value) => {
    vi.stubEnv('CALENDAR_GOOGLE_ADD_FOR', value);
    expect((await list()).status).toBe(404);
    expect((await post(event)).status).toBe(404);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('is open for the people who are named', async () => {
    vi.stubEnv('CALENDAR_GOOGLE_ADD_FOR', 'app-person, website-person');
    expect((await list()).status).toBe(200);
    expect((await post(event)).status).toBe(200);
  });
});

describe('what a request may contain', () => {
  const guest = { email: 'guest@example.com' };
  it.each([
    ['guests', { guests: [guest] }],
    ['attendees', { attendees: [guest] }],
    ['an invitation', { invitation: { guests: [guest], timeZone: 'UTC' } }],
    ['a wish to send e-mails', { sendUpdates: 'all' }],
    ['a video call', { conferenceData: {} }],
    ['an attachment', { attachments: [] }],
    ['a repeat', { recurrence: ['RRULE:FREQ=DAILY'] }],
    ['a reminder', { reminders: {} }],
    ['a source', { source: { provider: 'google' } }],
    ['no title', { title: '  ' }],
    ['a title that is too long', { title: 'x'.repeat(256) }],
    ['a description that is too long', { description: 'x'.repeat(10_001) }],
    ['a place that is too long', { location: 'x'.repeat(501) }],
    ['a zero character', { title: 'a\u0000b' }],
    ['half a character', { title: 'a\ud83d' }],
    ['a time without a zone', { start_at: '2027-01-04T02:00:00' }],
    ['only a date', { start_at: '2027-01-04' }],
    ['an end before its start', { end_at: '2027-01-04T01:00:00Z' }],
    ['an end at its start', { end_at: event.start_at }],
    ['more than 31 days', { end_at: '2027-02-04T02:00:01Z' }],
    ['a request id in capitals', { requestId: event.requestId.toUpperCase() }],
  ])('refuses %s', async (_, change) => {
    const response = await post({ ...event, ...change });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON', async () => {
    expect((await post('{')).status).toBe(400);
  });

  it('keeps emoji and an event across midnight', async () => {
    const change = { title: '🎉 Tết', end_at: '2027-01-05T03:00:00Z' };
    expect((await post({ ...event, ...change })).status).toBe(200);
  });
});

describe('answers', () => {
  it('names the reason without any text of Google', async () => {
    mocks.add.mockRejectedValue(new GoogleAddError('GOOGLE_REFUSED'));
    const response = await post(event);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      code: 'GOOGLE_REFUSED',
      error: 'Google did not accept this event',
    });
  });

  // An app takes 404 on a first try as "nothing was saved".
  it.each([
    'CALENDAR_UNAVAILABLE',
    'EVENT_DELETED',
    'EVENT_TEXT_TOO_LONG',
    'GOOGLE_REFUSED',
    'ID_USED',
    'NOT_CONFIRMED',
    'STILL_SAVING',
  ] as const)('never answers 404 once adding has begun: %s', async (code) => {
    mocks.add.mockRejectedValue(new GoogleAddError(code));
    expect((await post(event)).status).not.toBe(404);
  });

  it('calls every unknown failure "not confirmed"', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.add.mockRejectedValue(new Error('secret'));
    const response = await post(event);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'NOT_CONFIRMED' });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
  });

  it('lists the calendars to choose from', async () => {
    const response = await GET(
      new Request('https://calendar.example.invalid/google-events'),
      params
    );
    expect(await response.json()).toEqual({
      calendars: [{ connectionId: 'main' }],
    });
    expect(mocks.list).toHaveBeenCalledWith({
      sbAdmin: { admin: true },
      wsId: 'workspace',
      userId: 'website-person',
    });
  });
});
