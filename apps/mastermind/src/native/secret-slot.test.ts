import { randomBytes } from 'node:crypto';
import {
  createAppRedeemProof,
  MASTERMIND_LOGIN_TRANSACTION_PARAM,
  verifyMastermindLoginTransaction,
} from '@tuturuuu/auth/app-redeem-proof';
import {
  createAppSessionToken,
  createAppSessionTokenPair,
} from '@tuturuuu/auth/app-session-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { MastermindEnvironment } from './auth';
import { mastermindRequest } from './request';
import {
  exchangeHandoff,
  HOST_REFRESH_COOKIE,
  loginRedirect,
  refreshSession,
} from './session';

const now = Date.now();
const email = 'owner@example.invalid';
const current = randomBytes(48).toString('hex');
const next = randomBytes(48).toString('hex');
const unrelated = randomBytes(48).toString('hex');
const mfa = {
  sessionId: 'web-session',
  verifiedAt: Math.floor(now / 1000) - 60,
};
const web = vi.fn<typeof fetch>();
let base: MastermindEnvironment;

beforeEach(() => {
  base = {
    MASTERMIND_OWNER_EMAIL: email,
    OWNER_IDS: 'owner',
    TUTURUUU_APP_COORDINATION_SECRET: current,
  };
  web.mockReset();
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === 'https://tuturuuu.com/api/v1/mastermind/access')
        return Response.json({ enabled: true });
      return web(input, init);
    }
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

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
const withSlot = (
  signer?: string,
  slot: string | null = next
): MastermindEnvironment => ({
  ...base,
  ...(slot === null ? {} : { APP_COORDINATION_TOKEN_NEXT_SECRET: slot }),
  ...(signer === undefined ? {} : { APP_COORDINATION_TOKEN_SIGNER: signer }),
});
const access = (secret: string) =>
  createAppSessionToken(
    {
      targetApp: 'mastermind',
      userId: 'owner',
      email,
      expiresInSeconds: 300,
      mfa,
    },
    { secret, now: new Date(now - 1000) }
  ).token;
const admit = (worker: MastermindEnvironment, secret: string) => {
  let reads = 0;
  return mastermindRequest(
    new Request('https://mastermind.tuturuuu.com/ship', {
      headers: { Authorization: `Bearer ${access(secret)}` },
    }),
    worker,
    () => {
      reads++;
      return new Response(`page ${reads}`);
    },
    now
  ).then((response) => ({ status: response.status, reads }));
};
const issued = (secret: string) => {
  const pair = createAppSessionTokenPair(
    { targetApp: 'mastermind', userId: 'owner', email, mfa },
    { secret, now: new Date(now - 1000) }
  );
  return {
    valid: true,
    userId: 'owner',
    appSessionToken: pair.access.token,
    appSessionExpiresAt: pair.access.expiresAt,
    appSessionRefreshToken: pair.refresh.token,
    appSessionRefreshExpiresAt: pair.refresh.expiresAt,
  };
};
const redeemProof = () => {
  const request = web.mock.calls[0]?.[0] as Request | undefined;
  return request?.headers.get('x-tuturuuu-app-redeem-proof') ?? null;
};

test('a session signed with the slot verifies while the signer is current', async () => {
  expect(await admit(withSlot(), next)).toEqual({ status: 200, reads: 1 });
  expect(await admit(withSlot('current'), next)).toEqual({
    status: 200,
    reads: 1,
  });
  expect(await admit(withSlot(), current)).toEqual({ status: 200, reads: 1 });
});

test('a session signed with the current secret still verifies once the signer is next', async () => {
  expect(await admit(withSlot('next'), current)).toEqual({
    status: 200,
    reads: 1,
  });
  expect(await admit(withSlot('next'), next)).toEqual({
    status: 200,
    reads: 1,
  });
});

test('without the slot a slot-signed session and an unrelated secret are refused', async () => {
  expect((await admit(base, next)).status).toBe(403);
  expect((await admit(withSlot('next'), unrelated)).status).toBe(403);
  expect((await admit(withSlot(), unrelated)).reads).toBe(0);
});

test('a missing slot with signer next, and an unknown signer, refuse every session', async () => {
  for (const worker of [
    withSlot('next', null),
    withSlot('next', ''),
    withSlot('next', '   '),
    withSlot('previous'),
    withSlot('Nxt'),
    withSlot('current', 'short'),
    ...nonLiteralSigners.map((signer) => withSlot(signer)),
  ]) {
    for (const secret of [current, next]) {
      expect(await admit(worker, secret)).toEqual({ status: 403, reads: 0 });
    }
  }
});

test('the redeem proof is signed by the current secret until the signer is next', async () => {
  for (const [worker, signer] of [
    [base, current],
    [withSlot(), current],
    [withSlot('current'), current],
    [withSlot('next'), next],
  ] as const) {
    web.mockReset();
    web.mockResolvedValueOnce(Response.json(issued(current)));
    expect(
      await exchangeHandoff('t', 'v'.repeat(43), worker, now)
    ).toMatchObject({ userId: 'owner' });
    expect(redeemProof()).toBe(createAppRedeemProof('mastermind', 't', signer));
  }
});

test('a handoff issued with the slot is accepted by a verifier holding it, and refused without it', async () => {
  web.mockResolvedValueOnce(Response.json(issued(next)));
  expect(
    await exchangeHandoff('t', 'v'.repeat(43), withSlot(), now)
  ).toMatchObject({ userId: 'owner' });
  web.mockResolvedValueOnce(Response.json(issued(next)));
  expect(await exchangeHandoff('t', 'v'.repeat(43), base, now)).toBeNull();
});

test('handoff and refresh sign nothing and call nothing when the signer config is unusable', async () => {
  for (const worker of [
    withSlot('next', null),
    withSlot('previous'),
    withSlot('next', 'short'),
    ...nonLiteralSigners.map((signer) => withSlot(signer)),
  ]) {
    web.mockReset();
    web.mockResolvedValue(Response.json(issued(current)));
    expect(await exchangeHandoff('t', 'v'.repeat(43), worker, now)).toBeNull();
    expect(
      await refreshSession(
        new Request('https://mastermind.tuturuuu.com/', {
          headers: {
            cookie: `__Host-mastermind_refresh=${issued(current).appSessionRefreshToken}`,
          },
        }),
        worker,
        now
      )
    ).toBeNull();
    expect(web).not.toHaveBeenCalled();
  }
});

test('a refresh credential signed with the slot is renewed through Web', async () => {
  web.mockResolvedValueOnce(Response.json(issued(next)));
  expect(
    await refreshSession(
      new Request('https://mastermind.tuturuuu.com/', {
        headers: {
          cookie: `__Host-mastermind_refresh=${issued(next).appSessionRefreshToken}`,
        },
      }),
      withSlot(),
      now
    )
  ).toMatchObject({ userId: 'owner' });
});

test('refresh rotation accepts a current-signed credential with the slot set', async () => {
  const incoming = issued(current);
  const rotated = issued(next);
  web.mockResolvedValueOnce(Response.json(rotated));

  const session = await refreshSession(
    new Request('https://mastermind.tuturuuu.com/', {
      headers: {
        cookie: `${HOST_REFRESH_COOKIE}=${incoming.appSessionRefreshToken}`,
      },
    }),
    withSlot('next'),
    now
  );

  expect(web).toHaveBeenCalledOnce();
  expect(session).toMatchObject({
    userId: 'owner',
    access: rotated.appSessionToken,
    refresh: rotated.appSessionRefreshToken,
  });
});

test('the sign-in transaction is signed by the signer only', async () => {
  const verifiedBy = async (worker: MastermindEnvironment, secret: string) => {
    const response = await loginRedirect(
      '/ship',
      { ...worker, MASTERMIND_SIGNIN_TRANSACTION: 'true' },
      {},
      now
    );
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', secret);
    const login = new URL(response.headers.get('Location') ?? '');
    const verify = login.searchParams.get('returnUrl') ?? '';
    return (
      new URL(verify).searchParams.has(MASTERMIND_LOGIN_TRANSACTION_PARAM) &&
      verifyMastermindLoginTransaction(verify, Math.floor(now / 1000)) !== null
    );
  };
  expect(await verifiedBy(withSlot('current'), current)).toBe(true);
  expect(await verifiedBy(withSlot('current'), next)).toBe(false);
  expect(await verifiedBy(withSlot('next'), next)).toBe(true);
  expect(await verifiedBy(withSlot('next'), current)).toBe(false);
});

test('the sign-in is unavailable when the signer config is unusable', async () => {
  for (const worker of [
    withSlot('next', null),
    withSlot('previous'),
    withSlot('next', 'short'),
    ...nonLiteralSigners.map((signer) => withSlot(signer)),
  ]) {
    expect(
      (
        await loginRedirect(
          '/',
          { ...worker, MASTERMIND_SIGNIN_TRANSACTION: 'true' },
          {},
          now
        )
      ).status
    ).toBe(503);
  }
});
