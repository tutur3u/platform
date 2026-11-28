import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { expect, test, vi } from 'vitest';
import { WORLDS_SESSION_COOKIE } from '../session/session.ts';
import { labsRoomName, verifyLabsAdmission } from './labs-admission.ts';
import {
  handleLabsRoomUpgrade,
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
  const verifyAccess = vi.fn(async () => 'member' as const);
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

test('forwards only handshake headers and a 30-second server-scoped join grant', async () => {
  const f = fixture();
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
  expect(f.verifyAccess).toHaveBeenCalledExactlyOnceWith({ serverId, actorId });
  expect(f.idFromName).toHaveBeenCalledExactlyOnceWith(labsRoomName(serverId));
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
  expect(verified).toMatchObject({ actorId, serverId, role: 'member' });
  expect(verified?.expiresAt).toBe(now / 1000 + 30);
});
