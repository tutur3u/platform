import { NextRequest, NextResponse } from 'next/server';
import { expect, it, vi } from 'vitest';
import { auth, NOW, rpc, sessionRow, store } from './vault-test-fixture';

vi.mock('@/lib/auth/diagnostics', () => ({
  createAuthDiagnosticCode: () => 'fixture',
  logAuthDiagnostic: vi.fn(),
}));

const origin = 'https://tuturuuu.com';
const device = 'device-cookie=device-1.secret-1';
const accounts = ['user-a', 'user-b'];

it('keeps the device on a 500, then rejects every saved account after retry', async () => {
  const { CookieJar } = await vi.importActual<{
    CookieJar: new () => {
      setCookieSync(header: string, url: string): unknown;
      getCookieStringSync(url: string): string;
    };
  }>('jsdom');
  const { POST: logout } =
    await import('@/app/api/v1/auth/accounts/logout-all/route');
  const { POST: switchAccount } =
    await import('@/app/api/v1/auth/accounts/switch/route');
  const jar = new CookieJar();
  jar.setCookieSync(device + '; Path=/; HttpOnly; Secure', origin);
  jar.setCookieSync(
    'sb-test-auth-token=session; Path=/; HttpOnly; Secure',
    origin
  );
  store.devices = [
    {
      active_user_id: 'user-a',
      id: 'device-1',
      last_seen_at: NOW,
      revoked_at: null,
      secret_hash: 'hashed:secret-1',
    },
  ];
  store.sessions = accounts.map((id) => sessionRow(id, 'refresh-' + id));
  auth.getUser
    .mockResolvedValueOnce({ data: { user: { id: 'user-a' } } })
    .mockResolvedValue({ data: { user: null } });
  auth.signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ error: null });

  async function post(accountId?: string) {
    const action = accountId ? 'switch' : 'logout-all';
    const url = `${origin}/api/v1/auth/accounts/${action}`;
    const request = new NextRequest(url, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        cookie: accountId ? device : jar.getCookieStringSync(url),
      },
      body: JSON.stringify({ accountId }),
    });
    // Bridge next/headers writes to the response as the route runtime does.
    const outgoing = new NextResponse();
    store.cookies = {
      get: request.cookies.get.bind(request.cookies),
      getAll: request.cookies.getAll.bind(request.cookies),
      set: outgoing.cookies.set.bind(outgoing.cookies),
    };
    const response = await (accountId ? switchAccount : logout)(request);
    for (const header of outgoing.headers.getSetCookie()) {
      response.headers.append('set-cookie', header);
    }
    for (const header of response.headers.getSetCookie()) {
      jar.setCookieSync(header, url);
    }
    return response;
  }

  store.deviceFailure = 'delete';
  expect((await post()).status).toBe(500);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(jar.getCookieStringSync(origin)).toBe(device);
  expect(store.devices).toHaveLength(1);

  delete store.deviceFailure;
  const retry = await post();
  expect(retry.status).toBe(200);
  expect(await retry.json()).toMatchObject({ success: true });
  expect(store.deviceDeletes).toBe(2);
  expect(store.devices).toHaveLength(0);
  expect(jar.getCookieStringSync(origin)).toBe('');

  for (const accountId of accounts) {
    const replay = await post(accountId);
    expect(replay.status).toBe(410);
    expect(await replay.json()).toMatchObject({
      success: false,
      requiresReauth: true,
      error: 'No account device found',
    });
  }
  expect(auth.setSession).not.toHaveBeenCalled();
});
