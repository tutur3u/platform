import { afterEach, expect, test, vi } from 'vitest';
import { matchesWebAccount } from './web-account.ts';

afterEach(() => vi.unstubAllGlobals());
test.each([204, 200, 302, 307, 401, 503])(
  'only an explicit Web match admits the actor (%i)',
  async (status) => {
    const call = vi.fn(
      async (_url: URL, _init: RequestInit) => new Response(null, { status })
    );
    vi.stubGlobal('fetch', call);
    const request = new Request('https://tuturuuu.com/worlds/api/session', {
      headers: {
        cookie:
          'tuturuuu_ended_sessions=ended; __Secure-sb-test-auth-token.0=first; __Secure-sb-test-auth-token.1=second; unrelated=other; __Secure-worlds_login_state=private; __Secure-worlds_session=old',
      },
    });
    expect(await matchesWebAccount(request, 'new')).toBe(
      status === 204 ? true : status === 401 ? false : null
    );
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      new URL('https://tuturuuu.com/api/v1/auth/cross-app-return'),
      expect.objectContaining({
        method: 'HEAD',
        redirect: 'manual',
        cache: 'no-store',
        headers: {
          cookie:
            'tuturuuu_ended_sessions=ended; __Secure-sb-test-auth-token.0=first; __Secure-sb-test-auth-token.1=second; __Secure-worlds_session=new',
        },
      })
    );
  }
);
test('a lost identity response denies admission without retry', async () => {
  const call = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', call);
  expect(
    await matchesWebAccount(
      new Request('https://tuturuuu.com/worlds/api/session'),
      'token'
    )
  ).toBeNull();
  expect(call).toHaveBeenCalledTimes(1);
});
