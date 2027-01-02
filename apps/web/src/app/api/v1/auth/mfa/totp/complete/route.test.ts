import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  store: new Map<string, number>(),
  challengeAndVerify: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
  signedInUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({ data: null, error: null }),
      getUser: mocks.signedInUser,
      mfa: { challengeAndVerify: mocks.challengeAndVerify },
    },
  }),
  createAdminClient: async () => {
    const query: Record<string, unknown> = {
      insert: async () => ({ error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
    };
    for (const method of ['select', 'eq', 'not', 'order', 'limit'])
      query[method] = () => query;
    return {
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
      from: () => query,
      rpc: async () => ({ data: [], error: null }),
    };
  },
}));

// The real limits run on this store.
vi.mock(
  '../../../../../../../../../../packages/utils/src/upstash-rest',
  () => ({
    hasUpstashRestEnv: () => true,
    getUpstashRestRedisClient: async () => ({
      get: async (key: string) => mocks.store.get(key) ?? null,
      incr: async (key: string) => {
        const count = (mocks.store.get(key) ?? 0) + 1;
        mocks.store.set(key, count);
        return count;
      },
      expire: async () => 1,
      ttl: async () => 300,
      del: async (...keys: string[]) =>
        keys.filter((key) => mocks.store.delete(key)).length,
    }),
  })
);

vi.mock('@tuturuuu/utils/abuse-protection', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/abuse-protection')>()),
  extractIPFromHeaders: (headers: Headers) => headers.get('x-test-address'),
}));

import * as route from './route';

const USER_ID = '00000000-0000-4000-8000-00000000000a';
const FIRST = '00000000-0000-4000-8000-0000000000f1';
const SECOND = '00000000-0000-4000-8000-0000000000f2';
const UNFINISHED = '00000000-0000-4000-8000-0000000000f0';
const CODE = '123456';
const wrongCode = {
  data: null,
  error: { code: 'mfa_verification_failed', status: 422, message: 'detail' },
};

const factor = (id: string, status = 'verified', factor_type = 'totp') => ({
  id,
  status,
  factor_type,
});

function signedInAs(factors: ReturnType<typeof factor>[]) {
  const user = { id: USER_ID, app_metadata: {}, factors };
  const result = { data: { user }, error: null };
  mocks.signedInUser.mockResolvedValue(result);
  mocks.getUser.mockResolvedValue(result);
}

/** The provider accepts the code for this authenticator only. */
function accepts(id: string) {
  mocks.challengeAndVerify.mockImplementation(async ({ factorId }) =>
    factorId === id
      ? {
          data: {
            access_token: 'synthetic-access',
            refresh_token: 'synthetic-refresh',
          },
          error: null,
        }
      : wrongCode
  );
}

const desktop = {
  'content-type': 'application/json',
  'x-tuturuuu-account-action': '1',
};

/** Attempts that are counted right now. */
const counted = () =>
  [...mocks.store].flatMap(([key, count]) =>
    key.startsWith('mfa:verify:failed:') ? [count] : []
  );

function complete(
  body: unknown = { code: CODE },
  headers: Record<string, string> = desktop,
  address = '203.0.113.10'
) {
  return route.POST(
    new Request('https://tuturuuu.com/api/v1/auth/mfa/totp/complete', {
      method: 'POST',
      headers: { 'x-test-address': address, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.store.clear();
  signedInAs([factor(FIRST)]);
  accepts(FIRST);
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: USER_ID, aal: 'aal2', session_id: 'session' } },
    error: null,
  });
});

describe('finishing the second step with one code', () => {
  it('answers a POST only', () => {
    expect(Object.keys(route)).toEqual(['POST']);
  });

  it('completes without a token in the answer', async () => {
    const response = await complete();
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(JSON.parse(body)).toEqual({ status: 'complete' });
    expect(body).not.toContain('synthetic-');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.getClaims).toHaveBeenCalledExactlyOnceWith('synthetic-access');
    expect(counted()).toEqual([]);
  });

  it.each([
    ['https://tuturuuu.com', 200],
    ['https://unregistered.tuturuuu.com', 403],
    ['https://tuturuuu.com.attacker.invalid', 403],
    ['null', 403],
  ])('follows the account rule for a page from %s', async (origin, status) => {
    const response = await complete(undefined, {
      'content-type': 'application/json',
      origin,
    });
    expect(response.status).toBe(status);
    if (status === 403) expect(mocks.signedInUser).not.toHaveBeenCalled();
  });

  it.each([
    ['without the action header', { 'x-tuturuuu-account-action': '' }],
    ['with a foreign origin', { origin: 'https://attacker.invalid' }],
    ['from a page of another site', { 'sec-fetch-site': 'cross-site' }],
    ['with a referring page', { referer: 'https://attacker.invalid/' }],
  ])('refuses the desktop call %s', async (_name, headers) => {
    const response = await complete(undefined, { ...desktop, ...headers });
    expect(response.status).toBe(403);
    expect(mocks.signedInUser).not.toHaveBeenCalled();
  });

  it('accepts JSON only', async () => {
    const response = await complete(undefined, {
      ...desktop,
      'content-type': 'text/plain',
    });
    expect(response.status).toBe(415);
    expect(mocks.signedInUser).not.toHaveBeenCalled();
  });

  it.each([
    ['a sign-in token', { authorization: 'Bearer eyJsession' }],
    ['an app token', { authorization: 'Bearer ttr_app_token' }],
    ['an app cookie', { cookie: 'tuturuuu_app_session=ttr_app_token' }],
    ['a cookie with two readings', { cookie: 'sb-project-auth-token=%zz' }],
  ])('refuses %s', async (_name, headers) => {
    const response = await complete(undefined, { ...desktop, ...headers });
    expect(response.status).toBe(401);
    expect(mocks.signedInUser).not.toHaveBeenCalled();
    expect(mocks.challengeAndVerify).not.toHaveBeenCalled();
  });

  it('refuses a caller without a session', async () => {
    mocks.signedInUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await complete()).status).toBe(401);
    expect(mocks.challengeAndVerify).not.toHaveBeenCalled();
  });

  it.each([
    'not json',
    { code: '12345' },
    { code: '1234567' },
    { code: 123456 },
    { code: '12345a' },
    { code: CODE, factorId: FIRST },
    { code: CODE, userId: USER_ID },
  ])('refuses the body %j with the same answer', async (body) => {
    const response = await complete(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Verification failed' });
    expect(mocks.challengeAndVerify).not.toHaveBeenCalled();
  });

  it.each([
    ['unfinished', factor(UNFINISHED, 'unverified')],
    ['other', factor(UNFINISHED, 'verified', 'phone')],
  ])('never tries an %s authenticator', async (_name, extra) => {
    signedInAs([extra]);
    accepts(UNFINISHED);
    const response = await complete();
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Verification failed' });

    signedInAs([extra, factor(FIRST)]);
    expect((await complete()).status).toBe(400);
    expect(mocks.challengeAndVerify).toHaveBeenCalledExactlyOnceWith({
      factorId: FIRST,
      code: CODE,
    });
  });

  it('gives one plain answer for a wrong code', async () => {
    accepts('none');
    const response = await complete();
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Verification failed' });
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });

  it('counts several authenticators as one attempt', async () => {
    signedInAs([factor(SECOND), factor(FIRST)]);
    accepts('none');
    expect((await complete()).status).toBe(400);
    expect(mocks.challengeAndVerify).toHaveBeenCalledTimes(2);
    expect(counted()).toEqual([1, 1, 1]);

    accepts(SECOND);
    expect((await complete()).status).toBe(200);
    expect(counted()).toEqual([]);
  });

  it('goes on when the provider stops one of several authenticators', async () => {
    signedInAs([factor(FIRST), factor(SECOND)]);
    const limited = { data: null, error: { status: 429 } };
    const accepted = {
      data: { access_token: 'synthetic-access' },
      error: null,
    };
    mocks.challengeAndVerify.mockImplementation(async ({ factorId }) =>
      factorId === FIRST ? limited : accepted
    );
    expect((await complete()).status).toBe(200);

    mocks.challengeAndVerify.mockImplementation(async ({ factorId }) =>
      factorId === FIRST ? limited : wrongCode
    );
    const response = await complete();
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: 'Too many failed attempts',
    });
    expect(counted()).toEqual([1, 1, 1]);
  });

  it('stops at the limit for one address', async () => {
    accepts('none');
    for (let attempt = 0; attempt < 5; attempt++)
      expect((await complete()).status).toBe(400);
    accepts(FIRST);
    const response = await complete();
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ retryAfter: 300 });
    expect(mocks.challengeAndVerify).toHaveBeenCalledTimes(5);
  });

  it('stops at the limit for one account behind changing addresses', async () => {
    accepts('none');
    for (let attempt = 0; attempt < 5; attempt++)
      expect(
        (await complete(undefined, desktop, `203.0.113.${attempt}`)).status
      ).toBe(400);
    accepts(FIRST);
    const last = await complete(undefined, desktop, '203.0.113.99');
    expect(last.status).toBe(429);
    expect(mocks.challengeAndVerify).toHaveBeenCalledTimes(5);
  });

  it('lets only one of two requests at once use the last attempt', async () => {
    accepts('none');
    for (let attempt = 0; attempt < 4; attempt++) await complete();
    const answers = await Promise.all([complete(), complete()]);
    expect(answers.map(({ status }) => status).sort()).toEqual([400, 429]);
    expect(mocks.challengeAndVerify).toHaveBeenCalledTimes(5);
  });

  it('is complete only once the account rule lets the session through', async () => {
    mocks.getClaims.mockResolvedValue({
      data: { claims: { sub: USER_ID, aal: 'aal1', session_id: 'session' } },
      error: null,
    });
    const response = await complete();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: 'MFA_REQUIRED' });
  });

  it('refuses when the new session belongs to somebody else', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: SECOND, app_metadata: {}, factors: [] } },
      error: null,
    });
    expect((await complete()).status).toBe(401);
  });

  it('says that sign-in is unavailable when the provider cannot answer', async () => {
    mocks.challengeAndVerify.mockResolvedValue({
      data: null,
      error: { name: 'AuthRetryableFetchError', status: 0 },
    });
    const response = await complete();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'AUTH_UNAVAILABLE' });
  });

  it('logs no detail of an unexpected error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.challengeAndVerify.mockRejectedValue(new Error(`code ${CODE}`));
    expect((await complete()).status).toBe(503);
    expect(JSON.stringify(log.mock.calls)).not.toContain(CODE);
    log.mockRestore();
  });
});
