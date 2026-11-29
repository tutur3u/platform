import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { expect, test, vi } from 'vitest';
import { WORLDS_SESSION_COOKIE } from '../session/session.ts';
import { labsRoomName, verifyLabsAdmission } from './labs-admission.ts';
import {
  handleLabsRoomUpgrade,
  type LabsAccessVerifier,
  LABS_ROOM_INTERNAL_URL,
  LABS_SOCKET_PATH,
} from './labs-upgrade.ts';

const origin = 'https://tuturuuu.com';
const sessionSecret = 'synthetic-worlds-labs-session-fixture';
const roomSecret = 'synthetic-worlds-labs-admission-fixture';
const serverId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const now = 1_790_000_000_000;
const clock = () => now;
const joinUrl = `${origin}${LABS_SOCKET_PATH}?serverId=${serverId}`;

function fixture() {
  const token = createAppSessionToken(
    { targetApp: 'worlds', userId: actorId, expiresInSeconds: 120 },
    { secret: sessionSecret, now: new Date(now) }
  ).token;
  const roomFetch = vi.fn<(request: Request) => Promise<Response>>();
  const get = vi.fn(() => ({ fetch: roomFetch }));
  const idFromName = vi.fn((name: string) => name);
  const verifyAccess = vi.fn<LabsAccessVerifier>().mockResolvedValue('member');
  const env = {
    WORLDS_CONSOLIDATION_ENABLED: 'true',
    WORLDS_VIEWER_ORIGIN: origin,
    TUTURUUU_APP_COORDINATION_SECRET: sessionSecret,
    WORLDS_LABS_ADMISSION_SECRET: roomSecret,
    WORLDS_LABS_ROOMS: { get, idFromName },
  };
  const headers = {
    origin,
    upgrade: 'websocket',
    cookie: `${WORLDS_SESSION_COOKIE}=${token}`,
    authorization: 'Bearer browser-credential',
    'x-forwarded-for': 'browser-supplied',
    'sec-websocket-version': '13',
  };
  return { env, headers, get, idFromName, roomFetch, verifyAccess };
}

test.each(['false', 'TRUE', undefined])(
  'hides Labs before validating the request with consolidation set to %s',
  async (flag) => {
    const f = fixture();
    const response = await handleLabsRoomUpgrade(
      new Request(joinUrl),
      { ...f.env, WORLDS_CONSOLIDATION_ENABLED: flag },
      f.verifyAccess,
      clock
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(f.verifyAccess).not.toHaveBeenCalled();
    expect(f.get).not.toHaveBeenCalled();
  }
);

test.each([
  [{ method: 'POST', headers: { upgrade: 'websocket' } }, joinUrl, 426],
  [{}, joinUrl, 426],
  [{ headers: { upgrade: 'websocket' } }, joinUrl, 403],
  [{ headers: { upgrade: 'websocket', origin: `${origin}/` } }, joinUrl, 403],
  [
    { headers: { upgrade: 'websocket', origin } },
    joinUrl.replace(origin, 'https://worlds.tuturuuu.com'),
    403,
  ],
] satisfies Array<[RequestInit, string, number]>)(
  'rejects invalid method, protocol, or origin before access verification (%#)',
  async (init, url, status) => {
    const f = fixture();
    expect(
      (
        await handleLabsRoomUpgrade(
          new Request(url, init),
          f.env,
          f.verifyAccess,
          clock
        )
      ).status
    ).toBe(status);
    expect(f.verifyAccess).not.toHaveBeenCalled();
    expect(f.get).not.toHaveBeenCalled();
  }
);

test.each([
  '',
  '?serverId=invalid',
  `?serverId=${serverId}&serverId=${serverId}`,
  `?serverId=${serverId}&role=admin`,
  `?id=${serverId}`,
])('rejects malformed server queries (%s)', async (search) => {
  const f = fixture();
  const response = await handleLabsRoomUpgrade(
    new Request(origin + LABS_SOCKET_PATH + search, { headers: f.headers }),
    f.env,
    f.verifyAccess,
    clock
  );
  expect(response.status).toBe(400);
  expect(f.verifyAccess).not.toHaveBeenCalled();
  expect(f.get).not.toHaveBeenCalled();
});

test.each([
  { TUTURUUU_APP_COORDINATION_SECRET: ' ' },
  { WORLDS_LABS_ADMISSION_SECRET: undefined },
  { WORLDS_LABS_ADMISSION_SECRET: 'too-short' },
  { WORLDS_LABS_ROOMS: undefined },
])(
  'fails closed when room configuration is unavailable (%#)',
  async (missing) => {
    const f = fixture();
    const response = await handleLabsRoomUpgrade(
      new Request(joinUrl, { headers: f.headers }),
      { ...f.env, ...missing },
      f.verifyAccess,
      clock
    );
    expect(response.status).toBe(503);
    expect(f.verifyAccess).not.toHaveBeenCalled();
    expect(f.get).not.toHaveBeenCalled();
  }
);

test('requires a session before checking Labs access', async () => {
  const f = fixture();
  const response = await handleLabsRoomUpgrade(
    new Request(joinUrl, { headers: { ...f.headers, cookie: '' } }),
    f.env,
    f.verifyAccess,
    clock
  );
  expect(response.status).toBe(401);
  expect(f.verifyAccess).not.toHaveBeenCalled();
  expect(f.get).not.toHaveBeenCalled();
});

test('requires explicit server membership even for an authenticated actor', async () => {
  const f = fixture();
  const request = new Request(joinUrl, { headers: f.headers });
  const deny = vi.fn(async () => null);
  for (const verifier of [undefined, deny]) {
    const response = await handleLabsRoomUpgrade(
      request,
      f.env,
      verifier,
      clock
    );
    expect(response.status).toBe(403);
  }
  expect(deny).toHaveBeenCalledExactlyOnceWith({ serverId, actorId });
  expect(f.get).not.toHaveBeenCalled();
});

test.each(['member', 'admin'] as const)(
  'forwards only handshake headers and a 30-second server-scoped %s grant',
  async (role) => {
    const f = fixture();
    f.verifyAccess.mockResolvedValue(role);
    // Standard Response implementations cannot construct status 101.
    const switchingProtocols = new Response();
    vi.spyOn(switchingProtocols, 'status', 'get').mockReturnValue(101);
    f.roomFetch.mockResolvedValue(switchingProtocols);

    const response = await handleLabsRoomUpgrade(
      new Request(joinUrl, { headers: f.headers }),
      f.env,
      f.verifyAccess,
      clock
    );
    expect(response).toBe(switchingProtocols);
    expect(f.verifyAccess).toHaveBeenCalledExactlyOnceWith({
      serverId,
      actorId,
    });
    expect(f.idFromName).toHaveBeenCalledExactlyOnceWith(
      labsRoomName(serverId)
    );
    expect(f.get).toHaveBeenCalledExactlyOnceWith(labsRoomName(serverId));
    const forwarded = f.roomFetch.mock.calls[0]?.[0];
    expect(forwarded?.url).toBe(LABS_ROOM_INTERNAL_URL);
    expect(forwarded?.method).toBe('GET');
    expect(forwarded?.redirect).toBe('manual');
    expect(forwarded?.headers.get('origin')).toBe(origin);
    expect(forwarded?.headers.get('upgrade')).toBe('websocket');
    expect(forwarded?.headers.get('sec-websocket-version')).toBe('13');
    expect(forwarded?.headers.has('cookie')).toBe(false);
    expect(forwarded?.headers.has('x-forwarded-for')).toBe(false);
    const grant = forwarded?.headers
      .get('authorization')
      ?.match(/^Bearer (.+)$/)?.[1];
    expect(grant).toBeDefined();
    const verified = await verifyLabsAdmission(grant ?? '', roomSecret, clock);
    expect(verified).toMatchObject({ actorId, serverId, role });
    expect(verified?.expiresAt).toBe(now / 1000 + 30);
  }
);

test('does not reuse a previous admission after server access is revoked', async () => {
  const f = fixture();
  const accepted = new Response();
  vi.spyOn(accepted, 'status', 'get').mockReturnValue(101);
  f.roomFetch.mockResolvedValue(accepted);
  const request = () => new Request(joinUrl, { headers: f.headers });

  expect(
    await handleLabsRoomUpgrade(request(), f.env, f.verifyAccess, clock)
  ).toBe(accepted);

  f.verifyAccess.mockResolvedValue(null);
  const denied = await handleLabsRoomUpgrade(
    request(),
    f.env,
    f.verifyAccess,
    clock
  );
  expect(denied.status).toBe(403);
  expect(denied.headers.get('cache-control')).toBe('no-store');
  expect(f.verifyAccess.mock.calls).toEqual([
    [{ serverId, actorId }],
    [{ serverId, actorId }],
  ]);
  expect(f.roomFetch).toHaveBeenCalledOnce();
});

test('server scope stays bound to the requested ID even with workspace guest credentials', async () => {
  const f = fixture();
  const otherServer = '00000000-0000-4000-8000-000000000003';
  const access = vi.fn(async ({ serverId: requested }: { serverId: string }) =>
    requested === serverId ? ('member' as const) : null
  );
  const request = new Request(joinUrl.replace(serverId, otherServer), {
    headers: { ...f.headers, 'x-workspace-role': 'guest' },
  });
  const denied = await handleLabsRoomUpgrade(request, f.env, access, clock);
  expect(denied.status).toBe(403);
  expect(access).toHaveBeenCalledExactlyOnceWith({
    serverId: otherServer,
    actorId,
  });
  expect(f.idFromName).not.toHaveBeenCalled();
});

test('only admits an authorized socket when consolidation is enabled', async () => {
  const f = fixture();
  const accepted = new Response();
  vi.spyOn(accepted, 'status', 'get').mockReturnValue(101);
  f.roomFetch.mockResolvedValue(accepted);
  const request = () => new Request(joinUrl, { headers: f.headers });
  const denied = await handleLabsRoomUpgrade(
    request(),
    { ...f.env, WORLDS_CONSOLIDATION_ENABLED: 'false' },
    f.verifyAccess,
    clock
  );
  expect(denied.status).toBe(404);
  expect(f.verifyAccess).not.toHaveBeenCalled();
  expect(f.roomFetch).not.toHaveBeenCalled();

  expect(
    await handleLabsRoomUpgrade(request(), f.env, f.verifyAccess, clock)
  ).toBe(accepted);
  expect(f.verifyAccess).toHaveBeenCalledExactlyOnceWith({ serverId, actorId });
  expect(f.get).toHaveBeenCalledExactlyOnceWith(labsRoomName(serverId));
});
