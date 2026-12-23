import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ cookie: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.cookie }),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/meet-duration', () => ({
  isVerifiedMeetCreator: async () => false,
}));
vi.mock('../../../../../features/call/server/guest-event-network', () => ({
  meetEventClientIp: () => '203.0.113.4',
  meetEventNetworkAllowed: async () => true,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    throw new Error('offline');
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  resolveMeetGuestJoin: async () => ({ kind: 'available', meeting: {} }),
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/lib/guest-rate-limit',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@tuturuuu/meet-core/features/call/lib/guest-rate-limit')
    >()),
    checkMeetGuestJoinLimit: async () => ({ ok: true }),
  })
);
vi.mock('@tuturuuu/meet-core/features/call/server/guest-human-check', () => ({
  meetHumanCheckGuard: async () => null,
  meetHumanCheckScope: (id: string) => `meet:${id}`,
  meetHumanCheckSecret: () => 'secret-0123456789abcdef0123456789abcdef',
  meetHumanCheckStore: () => ({ incr: async () => 1 }),
}));
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/usage-limit', () => ({
  meetAiUsageGuard: async () => ({ selection: { kind: 'off' } }),
}));
vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  extractTurnstileRemoteIp: () => '198.51.100.66',
  verifyTurnstileToken: async () => undefined,
}));

import {
  meetGuestCookieName,
  readMeetGuestCookie,
} from '@tuturuuu/meet-core/features/call/lib/guest-cookie';
import {
  MEET_GUEST_COOKIE,
  signMeetGuestSession,
  verifyMeetGuestSession,
} from '@tuturuuu/meet-core/features/call/lib/guest-session';
import { DELETE, POST } from './route';

const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const second = '2c9d4a11-6f0e-4f5b-9a38-0d6c2f1b7e55';
const SECRET = 'meet-local-development-token-secret';

/** A browser's cookies, oldest first, as the routes read and write them. */
function browser() {
  const jar = new Map<string, string>();
  // Turnstile accepts a token once, and a new guest's id comes from it.
  let checks = 0;
  const header = () =>
    [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  const keep = (response: Response) => {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const name = pair.slice(0, pair.indexOf('='));
      if (cookie.includes('Max-Age=0')) jar.delete(name);
      else jar.set(name, pair.slice(pair.indexOf('=') + 1));
    }
    return response;
  };
  const get = (name: string) => {
    const value = jar.get(name);
    return value ? { value } : undefined;
  };
  mocks.cookie.mockImplementation(get);
  const call = (id: string, method: string, body?: unknown) =>
    new Request(`https://meet.test/api/meet-call/${id}/guest`, {
      method,
      headers: {
        origin: 'https://meet.test',
        'content-type': 'application/json',
        'user-agent': SAFARI,
        cookie: header(),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return {
    jar,
    join: async (id: string) =>
      keep(
        await POST(
          call(id, 'POST', {
            displayName: 'An',
            turnstileToken: `t-${++checks}`,
          }),
          { params: Promise.resolve({ meetingId: id }) }
        )
      ),
    leave: async (id: string) =>
      keep(
        await DELETE(call(id, 'DELETE'), {
          params: Promise.resolve({ meetingId: id }),
        })
      ),
    session: (id: string) =>
      verifyMeetGuestSession(readMeetGuestCookie({ get }, id), id, SECRET),
  };
}

beforeEach(() => {
  mocks.cookie.mockReset();
});

it('keeps a guest in the first meeting when they join a second', async () => {
  const guest = browser();
  expect((await guest.join(meetingId)).status).toBe(200);
  const first = await guest.session(meetingId);
  expect(first?.guestId).toBeTruthy();
  expect((await guest.join(second)).status).toBe(200);
  expect(await guest.session(meetingId)).toEqual(first);
  expect((await guest.session(second))?.meetingId).toBe(second);
});

it('never accepts the session of one meeting in another', async () => {
  const guest = browser();
  await guest.join(meetingId);
  expect(await guest.session(second)).toBeNull();
  const value = guest.jar.get(meetGuestCookieName(meetingId)) ?? '';
  guest.jar.set(meetGuestCookieName(second), value);
  expect(await guest.session(second)).toBeNull();
});

it('forgets only the meeting a guest leaves', async () => {
  const guest = browser();
  await guest.join(meetingId);
  await guest.join(second);
  await guest.leave(meetingId);
  expect(await guest.session(meetingId)).toBeNull();
  expect(await guest.session(second)).toMatchObject({ meetingId: second });
});

it('gives the next person in the tab a new guest id once someone leaves', async () => {
  const guest = browser();
  await guest.join(meetingId);
  const first = await guest.session(meetingId);
  // A reload or a lost connection sends no leave: the same guest comes back.
  await guest.join(meetingId);
  expect((await guest.session(meetingId))?.guestId).toBe(first?.guestId);
  // Leaving ends the session for every tab of this browser in the meeting.
  await guest.leave(meetingId);
  expect(await guest.session(meetingId)).toBeNull();
  await guest.join(meetingId);
  const next = await guest.session(meetingId);
  expect(next?.guestId).toBeTruthy();
  expect(next?.guestId).not.toBe(first?.guestId);
});

it('leaves the right meeting whatever the letter case of its id', async () => {
  const guest = browser();
  await guest.join(meetingId);
  await guest.join(second);
  await guest.leave(meetingId.toUpperCase());
  expect([...guest.jar.keys()]).toEqual([meetGuestCookieName(second)]);
});

it('keeps a session stored under the shared name until its meeting is left', async () => {
  const guest = browser();
  const shared = await signMeetGuestSession(
    {
      guestId: crypto.randomUUID(),
      meetingId,
      displayName: 'An',
      exp: Math.floor(Date.now() / 1000) + 600,
    },
    SECRET
  );
  guest.jar.set(MEET_GUEST_COOKIE, shared);
  await guest.join(second);
  expect(await guest.session(meetingId)).toMatchObject({ meetingId });
  await guest.leave(second);
  expect(guest.jar.get(MEET_GUEST_COOKIE)).toBe(shared);
  await guest.leave(meetingId);
  expect(guest.jar.size).toBe(0);
});

it('stays a guest in at most eight meetings, forgetting the oldest', async () => {
  const guest = browser();
  const ids = Array.from({ length: 9 }, () => crypto.randomUUID());
  for (const id of ids) await guest.join(id);
  expect([...guest.jar.keys()]).toEqual(
    ids.slice(1).map((id) => meetGuestCookieName(id))
  );
  // Joining one of them again drops nothing.
  await guest.join(ids[1] ?? '');
  expect(guest.jar.size).toBe(8);
});

it('clears no cookie for an invalid meeting or another site', async () => {
  const leave = (id: string, origin: string) =>
    DELETE(
      new Request(`https://meet.test/api/meet-call/${meetingId}/guest`, {
        method: 'DELETE',
        headers: { origin },
      }),
      { params: Promise.resolve({ meetingId: id }) }
    );
  const invalid = await leave('a; Domain=evil.test', 'https://meet.test');
  expect(invalid.status).toBe(404);
  expect(invalid.headers.getSetCookie()).toEqual([]);
  const crossSite = await leave(meetingId, 'https://evil.test');
  expect(crossSite.status).toBe(403);
  expect(crossSite.headers.getSetCookie()).toEqual([]);
});
