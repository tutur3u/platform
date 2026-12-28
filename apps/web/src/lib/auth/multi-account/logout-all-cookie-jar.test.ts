import { NextRequest, NextResponse } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { auth, NOW, rpc, sessionRow, store } from './vault-test-fixture';

vi.mock('@/lib/auth/diagnostics', () => ({
  createAuthDiagnosticCode: () => 'fixture',
  logAuthDiagnostic: vi.fn(),
}));

const origin = 'https://tuturuuu.com';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  delete store.deviceFailure;
  delete store.cookies;
});
const accounts = ['user-a', 'user-b'];

async function setup(mixed = true) {
  vi.stubEnv(
    'WEB_MULTI_ACCOUNT_SESSION_SECRET',
    'test-vault-secret-'.repeat(2)
  );
  vi.doUnmock('./crypto');
  const {
    createDeviceCookieValue,
    hashDeviceSecret,
    getDeviceCookieReadNames,
  } = await import('./crypto');
  const [primary, fallback] = getDeviceCookieReadNames(new Request(origin));
  const first = primary + '=' + createDeviceCookieValue('device-1', 'secret-1');
  const second =
    fallback + '=' + createDeviceCookieValue('device-2', 'secret-2');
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
  function present(cookie: string) {
    jar.setCookieSync(cookie + '; Path=/; HttpOnly; Secure', origin);
  }
  if (mixed) {
    present(first);
    present(second);
    jar.setCookieSync(
      'sb-test-auth-token=session; Path=/; HttpOnly; Secure',
      origin
    );
  }
  store.deviceDeletes = 0;
  store.devices = [1, 2].map((index) => ({
    active_user_id: 'user-a',
    id: 'device-' + index,
    last_seen_at: NOW,
    revoked_at: null,
    secret_hash: hashDeviceSecret('secret-' + index),
  }));
  store.sessions = store.devices.flatMap((device) =>
    accounts.map((id) => ({
      ...sessionRow(id, 'refresh-' + id),
      device_id: device.id,
    }))
  );
  auth.getUser
    .mockResolvedValueOnce({ data: { user: { id: 'user-a' } } })
    .mockResolvedValue({ data: { user: null } });
  auth.signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ error: null });

  async function post(accountId?: string, replayCookie?: string) {
    const action = accountId ? 'switch' : 'logout-all';
    const url = `${origin}/api/v1/auth/accounts/${action}`;
    const request = new NextRequest(url, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        cookie: replayCookie ?? jar.getCookieStringSync(url),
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

  return {
    first,
    second,
    jar,
    post,
    present,
    fallback,
    createDeviceCookieValue,
  };
}

it.each([false, true])(
  'rejects both devices after logout (partial failure: %s)',
  async (partial) => {
    const { first, second, jar, post } = await setup();
    expect(jar.getCookieStringSync(origin)).toContain(first);
    expect(jar.getCookieStringSync(origin)).toContain(second);
    if (partial) {
      store.deviceFailure = 'delete-first';
      expect((await post()).status).toBe(500);
      expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(jar.getCookieStringSync(origin)).not.toContain(
        'sb-test-auth-token'
      );
      expect(jar.getCookieStringSync(origin)).toContain(first);
      expect(jar.getCookieStringSync(origin)).toContain(second);
      expect(store.devices.map((row) => row.id)).toEqual(['device-1']);
      delete store.deviceFailure;
    }

    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true });
    expect(store.deviceDeletes).toBe(partial ? 3 : 2);
    expect(store.devices).toHaveLength(0);
    expect(jar.getCookieStringSync(origin)).toBe('');

    for (const cookie of [first, second]) {
      for (const accountId of accounts) {
        const replay = await post(accountId, cookie);
        expect(replay.status).toBe(410);
        expect(await replay.json()).toMatchObject({
          success: false,
          requiresReauth: true,
          error: 'No account device found',
        });
      }
    }
    expect(auth.setSession).not.toHaveBeenCalled();
  }
);

it.each(['signature', 'secret'])(
  'leaves the unrelated device intact for an invalid %s',
  async (invalid) => {
    const { second, post, present, fallback, createDeviceCookieValue } =
      await setup();
    present(
      invalid === 'signature'
        ? second + 'x'
        : fallback + '=' + createDeviceCookieValue('device-2', 'wrong-secret')
    );
    expect((await post()).status).toBe(200);
    expect(store.deviceDeletes).toBe(1);
    expect(store.devices.map((row) => row.id)).toEqual(['device-2']);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  }
);

it('retains both device cookies until vault configuration recovers', async () => {
  const { first, second, jar, post } = await setup();
  vi.stubEnv('WEB_MULTI_ACCOUNT_SESSION_SECRET', '');
  expect((await post()).status).toBe(500);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(jar.getCookieStringSync(origin)).toContain(first);
  expect(jar.getCookieStringSync(origin)).toContain(second);
  expect(store.deviceDeletes).toBe(0);
  vi.stubEnv(
    'WEB_MULTI_ACCOUNT_SESSION_SECRET',
    'test-vault-secret-'.repeat(2)
  );
  expect((await post()).status).toBe(200);
  expect(store.devices).toHaveLength(0);
  expect(jar.getCookieStringSync(origin)).toBe('');
});

it.each([false, true])(
  'retires app credentials on successful logout (mixed: %s)',
  async (mixed) => {
    const { jar, post, present } = await setup(mixed);
    if (!mixed)
      auth.getUser.mockReset().mockResolvedValue({ data: { user: null } });
    const names = [
      'tuturuuu_app_session',
      'tuturuuu_web_app_session',
      'tuturuuu_app_session_refresh',
      'tuturuuu_web_app_session_refresh',
    ];
    for (const name of names) {
      present(name + '=synthetic');
      expect(jar.getCookieStringSync(origin)).toContain(name + '=');
    }
    const worlds = origin + '/worlds';
    const worldsNames = [
      '__Secure-worlds_session',
      '__Secure-worlds_login_state',
      '__Secure-worlds_join',
    ];
    for (const name of worldsNames) {
      jar.setCookieSync(
        name + '=synthetic; Path=/worlds; HttpOnly; Secure',
        worlds
      );
      expect(jar.getCookieStringSync(worlds)).toContain(name + '=');
      expect(jar.getCookieStringSync(origin)).not.toContain(name + '=');
    }
    expect((await post()).status).toBe(200);
    for (const name of worldsNames)
      expect(jar.getCookieStringSync(worlds)).not.toContain(name + '=');
    if (!mixed) {
      expect(store.deviceDeletes).toBe(0);
      expect(store.devices).toHaveLength(2);
    }
    for (const name of names)
      expect(jar.getCookieStringSync(origin)).not.toContain(name + '=');
  }
);
