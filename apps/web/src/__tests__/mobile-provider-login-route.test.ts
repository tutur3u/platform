import { createHash } from 'node:crypto';
import { UnsecuredJWT } from 'jose';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/v1/auth/mobile/provider-login/route';

const mocks = vi.hoisted(() => ({
  checkLimit: vi.fn(),
  classify: vi.fn(),
  createDetachedClient: vi.fn(),
  getEnabled: vi.fn(),
  issueCredential: vi.fn(),
  recordFailure: vi.fn(),
  signIn: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { updateUserById: mocks.updateUser } },
  }),
  createDetachedClient: mocks.createDetachedClient,
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  checkPasswordLoginLimit: mocks.checkLimit,
  classifyPotentialSpamUserAgent: mocks.classify,
  extractIPFromHeaders: () => '203.0.113.7',
  extractUserAgentFromHeaders: () => 'TuturuuuNative/1',
  logAbuseEvent: vi.fn(),
  recordPasswordLoginFailure: mocks.recordFailure,
}));
vi.mock('@/lib/mobile-version-policy', () => ({
  getMobileProviderLoginEnabled: mocks.getEnabled,
}));
vi.mock('@/lib/auth/mobile-client-credential', () => ({
  issueMobileClientCredentialForSession: mocks.issueCredential,
}));

const nonce = 'n'.repeat(43);
const hashedNonce = createHash('sha256').update(nonce).digest('hex');
const issuers = {
  apple: 'https://appleid.apple.com',
  google: 'https://accounts.google.com',
};
const seconds = () => Math.floor(Date.now() / 1000);

function idToken(
  provider: keyof typeof issuers,
  claims: Record<string, unknown> = {}
) {
  return new UnsecuredJWT({
    iat: seconds(),
    iss: issuers[provider],
    nonce: hashedNonce,
    ...claims,
  }).encode();
}

function body(
  provider: keyof typeof issuers = 'google',
  claims?: Record<string, unknown>
) {
  return { idToken: idToken(provider, claims), nonce, provider };
}

async function post(json: unknown) {
  const response = await POST(
    new NextRequest('https://tuturuuu.com/api/v1/auth/mobile/provider-login', {
      body: JSON.stringify(json),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  );
  return { json: await response.json(), response };
}

const session = {
  access_token: 'access',
  expires_at: 2,
  expires_in: 1,
  refresh_token: 'refresh',
  token_type: 'bearer',
};
const signedIn = (user_metadata = {}) => ({
  data: { session, user: { id: 'user-1', user_metadata } },
  error: null,
});

describe('mobile provider login', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.checkLimit.mockResolvedValue({ allowed: true });
    mocks.classify.mockReturnValue({ riskLevel: 'allow' });
    mocks.createDetachedClient.mockReturnValue({
      auth: { signInWithIdToken: mocks.signIn },
    });
    mocks.getEnabled.mockResolvedValue(true);
    mocks.issueCredential.mockReturnValue({ expires_at: 3, token: 'client' });
    mocks.signIn.mockResolvedValue(signedIn());
    mocks.updateUser.mockResolvedValue({ error: null });
  });

  it('returns the session without setting cookies or allowing storage', async () => {
    const request = body('google', { at_hash: 'hash' });
    const { json, response } = await post({ ...request, accessToken: 'token' });

    expect(response.status).toBe(200);
    expect(json).toEqual({
      mobile_client: { expires_at: 3, token: 'client' },
      session,
      success: true,
    });
    expect(mocks.signIn).toHaveBeenCalledWith({
      access_token: 'token',
      nonce,
      provider: 'google',
      token: request.idToken,
    });
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mocks.recordFailure).not.toHaveBeenCalled();
  });

  it.each([
    ['no nonce claim', 'google', { nonce: undefined }],
    ['the nonce of another attempt', 'apple', { nonce: 'f'.repeat(64) }],
    ['the raw nonce as claim', 'google', { nonce }],
    ['a token older than ten minutes', 'google', { iat: seconds() - 660 }],
    ['a token from the future', 'apple', { iat: seconds() + 300 }],
    ['no issue time', 'google', { iat: undefined }],
    ['the token of the other provider', 'google', { iss: issuers.apple }],
  ] as const)(
    'refuses %s before Supabase',
    async (_label, provider, claims) => {
      const { json, response } = await post(body(provider, claims));

      expect(response.status).toBe(401);
      expect(json.code).toBe('PROVIDER_TOKEN_REJECTED');
      expect(mocks.recordFailure).toHaveBeenCalledWith('203.0.113.7');
      expect(mocks.signIn).not.toHaveBeenCalled();
    }
  );

  it('refuses a token that is not a JWT', async () => {
    const { response } = await post({ ...body(), idToken: 'not-a-token' });

    expect(response.status).toBe(401);
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('asks for the access token a Google token is tied to', async () => {
    const { json, response } = await post(body('google', { at_hash: 'hash' }));

    expect(response.status).toBe(400);
    expect(json.code).toBe('ACCESS_TOKEN_REQUIRED');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown provider', { provider: 'github' }],
    ['a missing nonce', { nonce: undefined }],
    ['a short nonce', { nonce: 'n'.repeat(31) }],
    ['a nonce with other characters', { nonce: `${nonce}+` }],
    ['a missing token', { idToken: undefined }],
  ])('refuses %s', async (_label, change) => {
    const { json, response } = await post({ ...body(), ...change });

    expect(response.status).toBe(400);
    expect(json.code).toBe('INVALID_REQUEST');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('is refused while the switch is off', async () => {
    mocks.getEnabled.mockResolvedValue(false);
    const { json, response } = await post(body());

    expect(response.status).toBe(403);
    expect(json.code).toBe('PROVIDER_LOGIN_DISABLED');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('is refused when the switch cannot be read', async () => {
    mocks.getEnabled.mockRejectedValue(new Error('database down'));
    const { json, response } = await post(body());

    expect(response.status).toBe(500);
    expect(json.code).toBe('PROVIDER_LOGIN_FAILED');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('refuses a blocked client', async () => {
    mocks.classify.mockReturnValue({ riskLevel: 'block' });
    const { json, response } = await post(body());

    expect(response.status).toBe(403);
    expect(json.code).toBe('REQUEST_BLOCKED');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('refuses an address over its limit', async () => {
    mocks.checkLimit.mockResolvedValue({ allowed: false, retryAfter: 42 });
    const { json, response } = await post(body());

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('42');
    expect(json).toMatchObject({ code: 'RATE_LIMITED', retryAfter: 42 });
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it.each([
    [400, 401, 'PROVIDER_TOKEN_REJECTED', 1],
    [403, 401, 'PROVIDER_TOKEN_REJECTED', 1],
    [429, 503, 'PROVIDER_LOGIN_UNAVAILABLE', 0],
    [500, 503, 'PROVIDER_LOGIN_UNAVAILABLE', 0],
    [undefined, 503, 'PROVIDER_LOGIN_UNAVAILABLE', 0],
  ])(
    'answers a Supabase %s with %s',
    async (providerStatus, status, code, failures) => {
      mocks.signIn.mockResolvedValue({
        data: { session: null, user: null },
        error: { code: 'refused', status: providerStatus },
      });
      const { json, response } = await post(body());

      expect(response.status).toBe(status);
      expect(json.code).toBe(code);
      expect(json).not.toHaveProperty('session');
      expect(mocks.recordFailure).toHaveBeenCalledTimes(failures);
    }
  );

  it('fails when Supabase answers without a session', async () => {
    mocks.signIn.mockResolvedValue({
      data: { session: null, user: null },
      error: null,
    });
    const { json, response } = await post(body());

    expect(response.status).toBe(500);
    expect(json.code).toBe('PROVIDER_LOGIN_FAILED');
  });

  it.each([
    ['stores the Apple name of an account without one', 'apple', {}, 'An'],
    [
      'keeps the name an account has',
      'apple',
      { full_name: 'Binh' },
      undefined,
    ],
    ['ignores a name sent with Google', 'google', {}, undefined],
  ] as const)('%s', async (_label, provider, metadata, stored) => {
    mocks.signIn.mockResolvedValue(signedIn(metadata));
    const { response } = await post({ ...body(provider), fullName: 'An' });

    expect(response.status).toBe(200);
    const [userId, update] = mocks.updateUser.mock.calls[0] ?? [];
    expect(userId).toBe('user-1');
    expect(update.user_metadata.full_name).toBe(stored);
  });

  it('keeps the sign-in when its details cannot be stored', async () => {
    mocks.updateUser.mockResolvedValue({ error: { status: 500 } });

    expect((await post(body())).response.status).toBe(200);
  });

  it('never logs tokens, the nonce or the name', async () => {
    mocks.signIn.mockResolvedValue({
      data: { session: null, user: null },
      error: { code: 'bad_jwt', message: 'secret detail', status: 400 },
    });
    const request = { ...body('apple'), fullName: 'Private Name' };
    await post(request);

    const logged = JSON.stringify([
      vi.mocked(console.warn).mock.calls,
      vi.mocked(console.error).mock.calls,
    ]);
    expect(logged).toContain('bad_jwt');
    for (const value of [request.idToken, nonce, 'Private Name', 'secret']) {
      expect(logged).not.toContain(value);
    }
  });
});
