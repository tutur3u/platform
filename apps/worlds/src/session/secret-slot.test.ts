import {
  APP_REDEEM_PROOF_HEADER,
  createAppRedeemProof,
} from '@tuturuuu/auth/app-redeem-proof';
import { createAppSessionToken } from '@tuturuuu/auth/app-session-core';
import { afterEach, expect, test, vi } from 'vitest';
import {
  handleWorldsSession,
  resolveWorldsActor,
  type WorldsSessionEnv,
} from './session.ts';

const origin = 'https://tuturuuu.com';
const current = 'synthetic-worlds-current-secret-fixture-key';
const next = 'synthetic-worlds-next-slot-secret-fixture-key';
const unrelated = 'synthetic-worlds-unrelated-secret-fixture-key';
const now = 1_800_000_000_000;
const base = {
  WORLDS_VIEWER_ORIGIN: origin,
  TUTURUUU_APP_COORDINATION_SECRET: current,
};
/** Anything but the literal `current` or `next` is refused, never normalized. */
const nonLiteralSigners = [
  'NEXT',
  'Next',
  ' next',
  'next ',
  'next\n',
  'current ',
  'CURRENT',
  ' ',
  '\t',
];

/** A `null` slot leaves the slot name unset. */
const withSlot = (signer?: string, slot: string | null = next) => ({
  ...base,
  ...(slot === null ? {} : { APP_COORDINATION_TOKEN_NEXT_SECRET: slot }),
  ...(signer === undefined ? {} : { APP_COORDINATION_TOKEN_SIGNER: signer }),
});
const unusable = [
  withSlot('next', null),
  withSlot('next', ''),
  withSlot('next', '   '),
  withSlot('previous'),
  withSlot('Nxt'),
  withSlot('current', 'short'),
  ...nonLiteralSigners.map((signer) => withSlot(signer)),
];
const session = (secret: string, at = now) =>
  createAppSessionToken(
    { targetApp: 'worlds', userId: 'actor-1', expiresInSeconds: 120 },
    { secret, now: new Date(at) }
  ).token;
const actorFor = (worker: WorldsSessionEnv, secret: string) =>
  resolveWorldsActor(
    new Request(`${origin}/worlds/mind`, {
      headers: { cookie: `__Secure-worlds_session=${session(secret)}` },
    }),
    worker,
    now
  );
const actor = { id: 'actor-1', sessionExpiresAt: now / 1000 + 120 };

afterEach(() => vi.unstubAllGlobals());

test('a session signed with the slot verifies while the signer is current', () => {
  expect(actorFor(withSlot(), next)).toEqual(actor);
  expect(actorFor(withSlot('current'), next)).toEqual(actor);
  expect(actorFor(withSlot(), current)).toEqual(actor);
});

test('a session signed with the current secret still verifies once the signer is next', () => {
  expect(actorFor(withSlot('next'), current)).toEqual(actor);
  expect(actorFor(withSlot('next'), next)).toEqual(actor);
});

test('without the slot a slot-signed session and an unrelated secret are refused', () => {
  expect(actorFor(base, next)).toBeNull();
  expect(actorFor(withSlot(), unrelated)).toBeNull();
  expect(actorFor(withSlot('next'), unrelated)).toBeNull();
});

test('a missing slot with signer next, and an unknown signer, refuse every session', () => {
  for (const worker of unusable) {
    for (const secret of [current, next]) {
      expect(actorFor(worker, secret)).toBeNull();
    }
  }
});

async function redeem(worker: WorldsSessionEnv, by: string) {
  const start = await handleWorldsSession(
    new Request(`${origin}/worlds/login`),
    worker
  );
  if (start.status !== 303) return { status: start.status };
  const login = new URL(start.headers.get('Location') ?? '');
  const callback = new URL(login.searchParams.get('returnUrl') ?? '');
  const cookie = (start.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
  callback.searchParams.set('targetApp', 'worlds');
  callback.searchParams.set('token', 'a'.repeat(64));
  const fetch = vi.fn(async (_request: Request) =>
    Response.json({
      valid: true,
      userId: 'actor-1',
      appSessionToken: session(by, Date.now()),
    })
  );
  vi.stubGlobal('fetch', fetch);
  const response = await handleWorldsSession(
    new Request(callback, { headers: { cookie } }),
    worker
  );
  const sent = fetch.mock.calls[0]?.[0] as Request | undefined;
  return {
    status: response.status,
    proof: sent?.headers.get(APP_REDEEM_PROOF_HEADER) ?? null,
  };
}

test('the redeem proof is signed by the current secret until the signer is next', async () => {
  const handoff = 'a'.repeat(64);
  for (const [worker, signer] of [
    [base, current],
    [withSlot(), current],
    [withSlot('current'), current],
    [withSlot('next'), next],
  ] as const) {
    expect(await redeem(worker, current)).toEqual({
      status: 303,
      proof: createAppRedeemProof('worlds', handoff, signer),
    });
  }
});

test('a handoff issued with the slot is accepted by a verifier holding it, and refused without it', async () => {
  expect((await redeem(withSlot(), next)).status).toBe(303);
  expect((await redeem(withSlot('next'), next)).status).toBe(303);
  expect((await redeem(base, next)).status).toBe(401);
  expect((await redeem(withSlot(), unrelated)).status).toBe(401);
});

test('login and callback are unavailable and call nothing when the signer config is unusable', async () => {
  for (const worker of unusable) {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const login = await handleWorldsSession(
      new Request(`${origin}/worlds/login`),
      worker
    );
    const callbackUrl = `${origin}/worlds/verify-token?targetApp=worlds&token=${'a'.repeat(64)}`;
    const callback = await handleWorldsSession(
      new Request(callbackUrl),
      worker
    );
    expect(login.status).toBe(503);
    expect(callback.status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  }
});
