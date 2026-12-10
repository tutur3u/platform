import { randomBytes } from 'node:crypto';
import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_REFRESH_COOKIE_NAME,
  createAppSessionToken,
  createAppSessionTokenPair,
} from '@tuturuuu/auth/app-session-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  getSatelliteAppSessionUser,
  type MastermindEnvironment,
  sessionSubject,
} from './auth';
import { mastermindRequest } from './request';
import { HOST_REFRESH_COOKIE, loginRedirect } from './session';

const now = Date.now();
const email = 'owner@example.invalid';
const mfa = {
  sessionId: 'web-session',
  verifiedAt: Math.floor(now / 1000) - 60,
};
const current = randomBytes(48).toString('hex');
const next = randomBytes(48).toString('hex');
const base: MastermindEnvironment = {
  MASTERMIND_OWNER_EMAIL: email,
  OWNER_IDS: 'owner',
  TUTURUUU_APP_COORDINATION_SECRET: current,
};
const staged = (signer: 'current' | 'next'): MastermindEnvironment => ({
  ...base,
  APP_COORDINATION_TOKEN_NEXT_SECRET: next,
  APP_COORDINATION_TOKEN_SIGNER: signer,
});
const unusable: MastermindEnvironment[] = [
  { ...base, APP_COORDINATION_TOKEN_SIGNER: 'previous' },
  { ...base, APP_COORDINATION_TOKEN_SIGNER: 'next' },
  { ...base, APP_COORDINATION_TOKEN_NEXT_SECRET: 'short' },
  { ...base, TUTURUUU_APP_COORDINATION_SECRET: undefined },
];
const access = (secret: string, targetApp = 'mastermind') =>
  createAppSessionToken(
    {
      targetApp,
      userId: 'owner',
      email,
      expiresInSeconds: 300,
      mfa,
    },
    { secret, now: new Date(now - 1000) }
  ).token;
const sessionPair = (secret: string, issuedAt = now - 1000) =>
  createAppSessionTokenPair(
    { targetApp: 'mastermind', userId: 'owner', email, mfa },
    { secret, now: new Date(issuedAt) }
  );
const request = (headers: Record<string, string>) =>
  new Request('https://mastermind.tuturuuu.com/ship', { headers });
const outbound = vi.fn<typeof fetch>();

beforeEach(() => {
  outbound.mockReset();
  outbound.mockImplementation(async () => Response.json({ enabled: true }));
  vi.stubGlobal('fetch', outbound);
});
afterEach(() => vi.unstubAllGlobals());

test('a signed-out request is refused before any permission or render work', async () => {
  for (const signer of ['current', 'next'] as const) {
    for (const secret of [current, next]) {
      const bearer = { Authorization: `Bearer ${access(secret)}` };
      const render = vi.fn(() => new Response('page'));
      const admitted = await mastermindRequest(
        request(bearer),
        staged(signer),
        render,
        now
      );
      expect(admitted.status).toBe(200);
      expect(render).toHaveBeenCalledTimes(1);

      render.mockClear();
      outbound.mockClear();
      const fenced = await mastermindRequest(
        request({ ...bearer, cookie: `${APP_LOGOUT_COOKIE_NAME}=1` }),
        staged(signer),
        render,
        now
      );
      expect(fenced.status).toBe(403);
      expect(render).not.toHaveBeenCalled();
      expect(outbound).not.toHaveBeenCalled();
    }
  }
});

test.each([
  { key: 'current', secret: current },
  { key: 'next', secret: next },
])(
  'the sign-out fence blocks the refresh retry for the $key key',
  async ({ secret }) => {
    const { refresh } = sessionPair(secret);
    const rotated = sessionPair(secret, now);
    const rotationResponse = () =>
      Response.json({
        valid: true,
        userId: 'owner',
        appSessionToken: rotated.access.token,
        appSessionExpiresAt: rotated.access.expiresAt,
        appSessionRefreshToken: rotated.refresh.token,
        appSessionRefreshExpiresAt: rotated.refresh.expiresAt,
      });
    const refreshCookie = `${HOST_REFRESH_COOKIE}=${refresh.token}`;
    const render = vi.fn(() => new Response('page'));

    outbound.mockResolvedValueOnce(rotationResponse());
    const admitted = await mastermindRequest(
      request({ cookie: refreshCookie }),
      staged('next'),
      render,
      now
    );
    expect(admitted.status).toBe(200);
    expect(render).toHaveBeenCalledOnce();

    render.mockClear();
    outbound.mockClear();
    outbound.mockResolvedValueOnce(rotationResponse());
    const response = await mastermindRequest(
      request({
        Authorization: `Bearer ${access(secret)}`,
        cookie: `${APP_LOGOUT_COOKIE_NAME}=1; ${refreshCookie}`,
      }),
      staged('next'),
      render,
      now
    );

    expect(outbound).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        url: 'https://tuturuuu.com/api/v1/auth/cross-app-session/refresh',
      })
    );
    expect(response.status).toBe(403);
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(render).not.toHaveBeenCalled();
  }
);

test('a slot-signed session for another app is not a Mastermind session', () => {
  const foreign = request({
    Authorization: `Bearer ${access(next, 'calendar')}`,
  });
  expect(
    getSatelliteAppSessionUser('mastermind', foreign, staged('current'), now)
  ).toBeNull();
});

test('an unusable configuration yields no access session user', () => {
  const signedIn = request({ Authorization: `Bearer ${access(current)}` });
  for (const env of unusable) {
    expect(
      getSatelliteAppSessionUser('mastermind', signedIn, env, now)
    ).toBeNull();
  }
});

const refreshSubjectRequest = (secret: string) =>
  request({
    cookie: `${APP_SESSION_REFRESH_COOKIE_NAME}=${sessionPair(secret).refresh.token}`,
  });

test('the path gate resolves a current-signed refresh subject with the slot set', () => {
  const refreshing = refreshSubjectRequest(current);
  expect(sessionSubject(refreshing, staged('current'), now)).toBe('owner');
  expect(sessionSubject(refreshing, staged('next'), now)).toBe('owner');
});

test('sessionSubject resolves a next-signed refresh while the signer is current', () => {
  const refreshing = refreshSubjectRequest(next);
  expect(sessionSubject(refreshing, staged('current'), now)).toBe('owner');
});

test('an unusable configuration names no subject for a valid refresh cookie', () => {
  const refreshing = refreshSubjectRequest(current);
  expect(sessionSubject(refreshing, base, now)).toBe('owner');
  for (const env of unusable) {
    expect(sessionSubject(refreshing, env, now)).toBeNull();
  }
});

test('the login helper starts no sign-in with an unusable configuration, signed or not', async () => {
  for (const env of unusable) {
    for (const flag of [undefined, 'true']) {
      const response = await loginRedirect(
        '/ship',
        { ...env, MASTERMIND_SIGNIN_TRANSACTION: flag },
        {},
        now
      );
      expect(response.status).toBe(503);
      expect(response.headers.get('Location')).toBeNull();
      expect(response.headers.get('Set-Cookie')).toBeNull();
    }
  }
});
