// @vitest-environment node
vi.mock('server-only', () => ({}));

import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieName, seal } from '@/lib/sso/browser-state';
import { configuration } from '@/lib/sso/config';
import { claimsHash } from '@/lib/sso/remembered-consent';
import ConsentPage from '../../../[locale]/(auth)/sso/consent/page';
import { GET as start } from './saml/[clientId]/sso/route';
import {
  actorId,
  type Browser,
  base,
  clientId,
  context,
  origin,
  postedResponse,
  type SsoWorld,
  ssoWorld,
} from './sso-world.fixture';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUser: vi.fn(),
  getClaims: vi.fn(),
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
  cloudflare: vi.fn(),
  limiter: vi.fn(),
  cookies: vi.fn(),
  headers: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: mocks.rpc,
    auth: {
      admin: {
        getUserById: mocks.getUserById,
        updateUserById: mocks.updateUserById,
      },
    },
  }),
}));
vi.mock('@tuturuuu/supabase/request/server', () => ({
  createRequestClient: async () => ({
    auth: { getUser: mocks.getUser, getClaims: mocks.getClaims },
  }),
}));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: mocks.cloudflare,
}));
vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
  headers: mocks.headers,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('../../../[locale]/(auth)/sso/consent/reauthenticate', () => ({
  Reauthenticate: () => 'reauthenticate',
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: mocks.limiter }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

let w: SsoWorld;
beforeAll(async () => {
  w = await ssoWorld(mocks);
});
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  w.reset();
});

async function consentPage(b: Browser) {
  const request = new NextRequest(origin, { headers: { cookie: b.cookie } });
  mocks.cookies.mockResolvedValue(request.cookies);
  mocks.headers.mockResolvedValue(request.headers);
  return renderToStaticMarkup(
    await ConsentPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve({ transaction: b.handle }),
    })
  );
}
/** A new request from the service provider in the same browser. */
async function next() {
  w.consumed = false;
  w.events = [];
  return w.browser();
}
/** The first sign-in, with the person's own approval. */
async function allow() {
  expect((await w.decide(await w.browser())).status).toBe(200);
  expect(w.events).toEqual(['approved', 'signed']);
}
/** The same transaction, sealed again as one whose request forces a sign-in. */
async function forced(b: Browser): Promise<Browser> {
  const state = { ...b.state, request: { ...b.state.request } };
  state.request.forceAuthn = true;
  state.request.issueInstant = new Date((w.mfaTime - 60) * 1000).toISOString();
  return {
    ...b,
    state,
    cookie: `${cookieName(b.handle)}=${await seal(state, configuration())}`,
  };
}
/** The decision itself refuses to go on, and the same sign-in can be approved. */
async function isAsked(b: Browser, actor?: Parameters<SsoWorld['decide']>[3]) {
  const refused = await w.decide(b, 'continue', {}, actor);
  expect(refused.status).toBe(303);
  expect(refused.headers.get('location')).toBe(
    `${origin}en/sso/consent?transaction=${b.handle}`
  );
  expect(refused.headers.get('set-cookie')).toBeNull();
  expect(w.events).toEqual([]);
  expect(await consentPage(b)).toContain(asks);
  expect((await w.decide(b, 'approve', {}, actor)).status).toBe(200);
  expect(w.events).toEqual(['approved', 'signed']);
}
const asks = 'value="approve"';
const goesOn = 'value="continue"';

describe('an approval in the same session', () => {
  it('asks once, then goes on with its own receipt and the real sign-in time', async () => {
    expect(await consentPage(await w.browser())).toContain(asks);
    w.mfaTime -= 3600;
    await allow();
    const b = await next();
    const page = await consentPage(b);
    expect(page).toContain(goesOn);
    expect(page).toContain('value="deny"');
    expect(page).not.toContain(asks);
    const response = await w.decide(b, 'continue');
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`action="${w.f.profile.acsUrl}"`);
    expect(postedResponse(html)).toContain(
      `AuthnInstant="${new Date(w.mfaTime * 1000).toISOString()}"`
    );
    expect(w.events).toEqual(['remembered', 'signed']);
  });
  it.each([
    ['a changed email', { email: 'renamed@example.test' }],
    [
      'a changed name',
      { user_metadata: { given_name: 'Other', family_name: 'Family' } },
    ],
  ])('asks again after %s', async (_, changes) => {
    await allow();
    w.signIn(changes);
    const b = await next();
    expect(await consentPage(b)).toContain(asks);
    await isAsked(b);
  });
  it('asks again after the application changes', async () => {
    await allow();
    w.snapshot.client.policy_revision = 2;
    const b = await next();
    expect(await consentPage(b)).toContain(asks);
    await isAsked(b);
  });
  it('asks again in another session', async () => {
    await allow();
    const { claims } = (await mocks.getClaims()).data;
    mocks.getClaims.mockResolvedValue({
      data: { claims: { ...claims, session_id: 'another' } },
      error: null,
    });
    const b = await next();
    expect(await consentPage(b)).toContain(asks);
    const actor = { userId: actorId, sessionId: 'another' };
    await isAsked(b, actor);
  });
  it('asks again after a denial', async () => {
    await allow();
    await w.decide(await next(), 'deny');
    expect(await consentPage(await next())).toContain(asks);
  });
  it('asks when the lookup fails', async () => {
    await allow();
    const b = await next();
    w.failRpc = 'sso_consent_remembered';
    expect(await consentPage(b)).toContain(asks);
  });
  it('goes on after a signed request too', async () => {
    w.signRequests();
    await allow();
    const b = await next();
    expect(b.state.request.provenance).toBe('signed');
    expect(await consentPage(b)).toContain(goesOn);
    expect((await w.decide(b, 'continue')).status).toBe(200);
    expect(w.events).toEqual(['remembered', 'signed']);
  });
  it.each([
    ['a broken signature', true],
    ['a signature the application is not set up for', false],
  ])('never starts on %s', async (_, required) => {
    await allow();
    w.signRequests();
    const signed = w.samlForm();
    if (!required) w.snapshot.saml.request_signing_mode = 'unsigned';
    const query = required
      ? signed.replace('Signature=', 'Signature=AAAA')
      : signed;
    mocks.rpc.mockClear();
    const response = await start(
      new NextRequest(`${base}/sso?${query}`),
      context
    );
    expect(response.status).not.toBe(303);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalledWith(
      'sso_create_transaction',
      expect.anything()
    );
  });
  it('asks for a new code after seven days, then goes on', async () => {
    const week = 7 * 24 * 3600;
    await allow();
    const passed = w.mfaTime;
    w.mfaTime = passed - week + 60;
    expect(await consentPage(await next())).toContain(goesOn);
    w.mfaTime = passed - week - 60;
    const b = await next();
    const page = await consentPage(b);
    expect(page).toContain('reauthenticate');
    expect(page).not.toContain('name="csrf"');
    for (const choice of ['continue', 'approve']) {
      const late = await next();
      const response = await w.decide(late, choice);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'sso_mfa_required' });
      expect(w.events).toEqual(['failed']);
    }
    // A new code in the same session: the earlier approval still counts.
    w.mfaTime = passed;
    const again = await next();
    expect(await consentPage(again)).toContain(goesOn);
    expect((await w.decide(again, 'continue')).status).toBe(200);
  });
  it('asks a request that forces authentication', async () => {
    await allow();
    const b = await forced(await next());
    expect(await consentPage(b)).toContain(asks);
    mocks.rpc.mockClear();
    expect((await w.decide(b, 'continue')).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await w.decide(b)).status).toBe(200);
  });
  it('keeps no approval of a request that forces authentication', async () => {
    const b = await forced(await w.browser());
    expect(await consentPage(b)).toContain('each_login');
    expect((await w.decide(b)).status).toBe(200);
    const recorded = mocks.rpc.mock.calls.filter(
      ([name]) => name === 'sso_record_consent'
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.[1]).not.toHaveProperty('p_claims_hash');
    expect(await consentPage(await next())).toContain(asks);
  });
});

describe('going on without a question', () => {
  it('needs an earlier approval', async () => {
    await isAsked(await w.browser());
  });
  it.each([
    'without MFA in the session',
    'after the assignment is removed',
    'after the address loses its approval',
    'after the authenticator is removed',
    'from another origin',
  ])('is refused %s', async (kind) => {
    await allow();
    const b = await next();
    if (kind === 'without MFA in the session') await w.withoutMfa();
    if (kind === 'after the assignment is removed') w.assigned = false;
    if (kind === 'after the address loses its approval')
      w.emailApproved = false;
    if (kind === 'after the authenticator is removed') w.factor = null;
    const response = await w.decide(
      b,
      'continue',
      kind === 'from another origin'
        ? { origin: 'https://evil.example.test' }
        : {}
    );
    expect(response.status).toBe(403);
    expect(w.events).not.toContain('remembered');
    expect(w.events).not.toContain('signed');
  });
});

describe('the stored hash', () => {
  const person = {
    userId: actorId,
    email: 'member@example.test',
    firstName: 'Given',
    lastName: 'Family',
  };
  it('changes with every shared value, the client, the person and the key', () => {
    const config = { transactionSecret: 'a'.repeat(43) };
    const hashes = [
      claimsHash(config, clientId, person),
      claimsHash({ transactionSecret: 'b'.repeat(43) }, clientId, person),
      claimsHash(config, actorId, person),
      claimsHash(config, clientId, { ...person, userId: clientId }),
      claimsHash(config, clientId, { ...person, email: 'other@example.test' }),
      claimsHash(config, clientId, { ...person, firstName: 'Family' }),
      claimsHash(config, clientId, { ...person, lastName: 'Given' }),
      // The same letters, split differently between the two names.
      claimsHash(config, clientId, {
        ...person,
        firstName: 'GivenF',
        lastName: 'amily',
      }),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
    for (const value of hashes) expect(value).toMatch(/^[0-9a-f]{64}$/u);
  });
});
