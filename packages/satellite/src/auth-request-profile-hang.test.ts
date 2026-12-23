// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

const session = {
  id: 'actor',
  email: 'synthetic@example.com',
  user_metadata: { display_name: 'Session Name' },
};
vi.mock('@tuturuuu/auth/app-session', () => ({
  APP_SESSION_SCOPE: 'app-session',
  getAppSessionClaimsFromRequest: () => null,
  getAppSessionUserFromRequest: () => null,
}));

// The real internal API client: only the network is replaced.
import { deferSatelliteCurrentUserFromRequest } from './auth-request';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const defer = () =>
  deferSatelliteCurrentUserFromRequest({
    request: new Request('https://calendar.example.test/personal'),
    targetApp: 'calendar',
    getSupabaseSessionUser: async () => session as never,
  });
const sessionAnswer = {
  user: { id: 'actor', display_name: 'Session Name' },
  profileRead: false,
};

/** Replaces the ten-second clock with one the test ends. */
function heldLimit() {
  const limit = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(limit.signal);
  return { limit, timeout };
}

it('ends the request to a profile service that hangs and answers from the session', async () => {
  const { limit, timeout } = heldLimit();
  const ended = vi.fn();
  const fetch = vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          ended();
          reject(init.signal?.reason);
        });
      })
  );
  vi.stubGlobal('fetch', fetch);

  const { read } = await defer();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  limit.abort(new DOMException('limit', 'TimeoutError'));
  await expect(read).resolves.toMatchObject(sessionAnswer);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('ends the wait between two tries as well', async () => {
  const { limit } = heldLimit();
  const fetch = vi.fn(
    async () =>
      new Response('{}', { status: 503, headers: { 'Retry-After': '1' } })
  );
  vi.stubGlobal('fetch', fetch);

  const { read } = await defer();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  limit.abort(new DOMException('limit', 'TimeoutError'));
  await expect(read).resolves.toMatchObject(sessionAnswer);
  expect(fetch).toHaveBeenCalledTimes(1);
});
