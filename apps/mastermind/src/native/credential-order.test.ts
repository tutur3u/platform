import { randomBytes } from 'node:crypto';
import {
  APP_SESSION_COOKIE_NAME,
  APP_SESSION_REFRESH_COOKIE_NAME,
  createAppSessionToken,
  createAppSessionTokenPair,
} from '@tuturuuu/auth/app-session-core';
import { expect, test } from 'vitest';
import {
  getSatelliteAppSessionUser,
  type MastermindEnvironment,
  sessionSubject,
} from './auth';

const now = Date.now();
const email = 'owner@example.invalid';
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
const access = (userId: string, secret: string) =>
  createAppSessionToken(
    { targetApp: 'mastermind', userId, email, expiresInSeconds: 300 },
    { secret, now: new Date(now - 1000) }
  ).token;
const request = (headers: Record<string, string>) =>
  new Request('https://mastermind.tuturuuu.com/ship', { headers });

test('the first credential decides the subject, whichever secret signed it', () => {
  for (const [bearer, cookie] of [
    [next, current],
    [current, next],
  ] as const) {
    const mixed = request({
      Authorization: `Bearer ${access('bearer-subject', bearer)}`,
      cookie: `${APP_SESSION_COOKIE_NAME}=${access('cookie-subject', cookie)}`,
    });
    for (const signer of ['current', 'next'] as const) {
      expect(
        getSatelliteAppSessionUser('mastermind', mixed, staged(signer), now)?.id
      ).toBe('bearer-subject');
      expect(sessionSubject(mixed, staged(signer), now)).toBe('bearer-subject');
    }
  }
});

test('a bearer no secret verifies falls through to the cookie', () => {
  const mixed = request({
    Authorization: `Bearer ${access('bearer-subject', randomBytes(48).toString('hex'))}`,
    cookie: `${APP_SESSION_COOKIE_NAME}=${access('cookie-subject', next)}`,
  });
  for (const signer of ['current', 'next'] as const) {
    expect(sessionSubject(mixed, staged(signer), now)).toBe('cookie-subject');
  }
});

test('the path gate reads the subject of a slot-signed refresh credential', () => {
  const { refresh } = createAppSessionTokenPair(
    { targetApp: 'mastermind', userId: 'owner', email },
    { secret: next, now: new Date(now - 1000) }
  );
  const refreshing = request({
    cookie: `${APP_SESSION_REFRESH_COOKIE_NAME}=${refresh.token}`,
  });
  for (const signer of ['current', 'next'] as const) {
    expect(sessionSubject(refreshing, staged(signer), now)).toBe('owner');
  }
  expect(sessionSubject(refreshing, base, now)).toBeNull();
});
