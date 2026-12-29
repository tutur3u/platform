import {
  CLI_REMOTE_ACCESS_TTL_SECONDS,
  createCliAppSession,
  verifyCliAccessToken,
  verifyCliRefreshToken,
} from '@tuturuuu/auth/cli-session';
import {
  type MfaSessionProof,
  REQUIRED_MFA_POLICY_KEY,
} from '@tuturuuu/utils/required-mfa-policy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeCliSessionStore } from './cli-session-store.test-support';
import {
  handleRemoteTokenExchange,
  handleRemoteTokenMint,
  type RemoteLoginDeps,
} from './remote-login-handlers';
import { hashRemoteLoginToken } from './remote-token';
import {
  handleCliSessionList,
  handleCliSessionRevoke,
} from './session-handlers';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => {
    throw new Error('tests inject the store and the Auth reader');
  }),
}));

const USER_ID = '6f3a1d2e-0000-4000-8000-000000000001';
const POLICY = {
  cliAccessTtlSeconds: 8 * 3600,
  cliRefreshTtlSeconds: 90 * 86400,
};

const TOTP = [{ factor_type: 'totp', status: 'verified' }];

function authUser(
  appMetadata: Record<string, unknown> = {},
  factors: unknown[] = []
) {
  return async (userId: string) => ({
    user: {
      app_metadata: appMetadata,
      email: 'User@Example.com',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      factors,
      id: userId,
    } as never,
  });
}

function cliTokens(
  sessionId?: string,
  userId = USER_ID,
  mfa?: MfaSessionProof
) {
  const session = createCliAppSession({ cliSessionId: sessionId, mfa, userId });
  return { access: session.access.token, refresh: session.refresh.token };
}

function mintRequest(
  tokens: { access: string; refresh: string },
  body: Record<string, unknown> = {}
) {
  return new Request('https://tuturuuu.com/api/cli/auth/remote/token', {
    body: JSON.stringify({
      host: 'macbook1',
      label: 'Macbook1 via M4',
      refreshToken: tokens.refresh,
      ...body,
    }),
    headers: { Authorization: `Bearer ${tokens.access}` },
    method: 'POST',
  });
}

function exchangeRequest(token: unknown) {
  return new Request('https://tuturuuu.com/api/cli/auth/remote/exchange', {
    body: JSON.stringify({ token }),
    method: 'POST',
  });
}

function bearer(access: string, url = 'https://tuturuuu.com/api/cli/sessions') {
  return new Request(url, { headers: { Authorization: `Bearer ${access}` } });
}

describe('CLI remote login', () => {
  let now: number;
  let fake: ReturnType<typeof createFakeCliSessionStore>;
  let deps: RemoteLoginDeps;
  let logs: string[];

  beforeEach(() => {
    now = Date.now();
    fake = createFakeCliSessionStore(() => now);
    deps = {
      checkSessionEnd: async () => 'live',
      readAuthUser: authUser(),
      resolvePolicy: async () => POLICY,
      store: fake.store,
    };
    logs = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        logs.push(JSON.stringify(args));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function registerMinter() {
    const sessionId = await fake.store.register({
      label: 'M4',
      refreshTtlSeconds: POLICY.cliRefreshTtlSeconds,
      userId: USER_ID,
    });
    return { sessionId, tokens: cliTokens(sessionId) };
  }

  async function mint(tokens: { access: string; refresh: string }, body = {}) {
    const response = await handleRemoteTokenMint(
      mintRequest(tokens, body),
      deps
    );
    return { body: await response.json(), response };
  }

  it('mints, exchanges once and creates a separate short-lived session', async () => {
    const minter = await registerMinter();
    const minted = await mint(minter.tokens);

    expect(minted.response.status).toBe(200);
    expect(minted.response.headers.get('cache-control')).toBe('no-store');
    expect(minted.body.token).toMatch(/^ttr_rlt_[A-Za-z0-9_-]{43}$/u);
    expect(Date.parse(minted.body.expiresAt) - now).toBe(120_000);
    // Only the digest is stored.
    expect([...fake.tokens.keys()]).toEqual([
      hashRemoteLoginToken(minted.body.token),
    ]);
    expect(JSON.stringify([...fake.tokens.values()])).not.toContain(
      minted.body.token
    );

    const exchanged = await handleRemoteTokenExchange(
      exchangeRequest(minted.body.token),
      deps
    );
    const session = await exchanged.json();
    expect(exchanged.status).toBe(200);
    expect(session.label).toBe('Macbook1 via M4');
    expect(session.email).toBe('user@example.com');
    expect(session.sessionId).not.toBe(minter.sessionId);
    expect(session.session.expires_in).toBe(CLI_REMOTE_ACCESS_TTL_SECONDS);

    const access = verifyCliAccessToken(session.session.access_token);
    expect(access.ok && access.claims.cli_session_id).toBe(session.sessionId);
    expect(fake.sessions.get(session.sessionId)).toMatchObject({
      minterSessionId: minter.sessionId,
      origin: 'remote',
      targetHost: 'macbook1',
    });

    // Replay: 409, and the session the token created is revoked.
    const replay = await handleRemoteTokenExchange(
      exchangeRequest(minted.body.token),
      deps
    );
    expect(replay.status).toBe(409);
    expect((await replay.json()).code).toBe('REMOTE_LOGIN_REPLAYED');
    expect(fake.sessions.get(session.sessionId)?.revokedAt).not.toBeNull();
    expect(fake.sessions.get(minter.sessionId)?.revokedAt).toBeNull();

    expect(logs.join('\n')).not.toContain(minted.body.token);
  });

  it('rejects an expired token', async () => {
    const minter = await registerMinter();
    const minted = await mint(minter.tokens, { ttlSeconds: 30 });
    now += 31_000;

    const response = await handleRemoteTokenExchange(
      exchangeRequest(minted.body.token),
      deps
    );
    expect(response.status).toBe(401);
    expect((await response.json()).code).toBe('REMOTE_LOGIN_EXPIRED');
  });

  it('refuses a TTL above the server maximum and malformed tokens', async () => {
    const minter = await registerMinter();
    expect(
      (await mint(minter.tokens, { ttlSeconds: 121 })).response.status
    ).toBe(400);
    expect(
      (await mint(minter.tokens, { host: '-oProxyCommand=x' })).response.status
    ).toBe(400);
    expect(
      (await mint(minter.tokens, { label: 'bad\u0007label' })).response.status
    ).toBe(400);
    expect(fake.tokens.size).toBe(0);

    for (const token of [null, 'ttr_app_x', `ttr_rlt_${'A'.repeat(42)}`]) {
      const response = await handleRemoteTokenExchange(
        exchangeRequest(token),
        deps
      );
      expect(response.status).toBe(401);
    }
  });

  it('blocks a minted session from minting again', async () => {
    const minter = await registerMinter();
    const minted = await mint(minter.tokens);
    const remote = await (
      await handleRemoteTokenExchange(exchangeRequest(minted.body.token), deps)
    ).json();
    const remoteTokens = {
      access: remote.session.access_token,
      refresh: remote.session.refresh_token,
    };

    const chained = await mint(remoteTokens, { host: 'third' });
    expect(chained.response.status).toBe(403);
    expect(chained.body.code).toBe('CLI_REMOTE_CHAINING_DENIED');
    expect(fake.tokens.size).toBe(1);
  });

  it('never grants a scope the minter lacks', async () => {
    const minter = await registerMinter();
    const escalated = await mint(minter.tokens, {
      scopes: ['cli:access', 'cli:admin'],
    });
    expect(escalated.response.status).toBe(403);
    expect(escalated.body.code).toBe('CLI_REMOTE_SCOPE_ESCALATION');

    const narrowed = await mint(minter.tokens, { scopes: ['cli:access'] });
    expect(narrowed.response.status).toBe(200);
  });

  it('limits minting to five tokens per hour', async () => {
    const minter = await registerMinter();
    for (let index = 0; index < 5; index += 1) {
      expect((await mint(minter.tokens)).response.status).toBe(200);
    }
    const limited = await mint(minter.tokens);
    expect(limited.response.status).toBe(429);
    expect(limited.response.headers.get('retry-after')).toBe('3600');
    expect(limited.body.code).toBe('CLI_REMOTE_RATE_LIMITED');

    now += 3_600_001;
    expect((await mint(minter.tokens)).response.status).toBe(200);
  });

  it('requires a registered session and a matching refresh-token proof', async () => {
    const legacy = await mint(cliTokens());
    expect(legacy.response.status).toBe(403);
    expect(legacy.body.code).toBe('CLI_SESSION_UNREGISTERED');

    const minter = await registerMinter();
    const other = await registerMinter();
    const mismatched = await mint({
      access: minter.tokens.access,
      refresh: other.tokens.refresh,
    });
    expect(mismatched.response.status).toBe(401);

    const unauthenticated = await handleRemoteTokenMint(
      new Request('https://tuturuuu.com/api/cli/auth/remote/token', {
        body: '{}',
        method: 'POST',
      }),
      deps
    );
    expect(unauthenticated.status).toBe(401);
    expect(fake.tokens.size).toBe(0);
  });

  it('refuses to mint for a login from around the last end of sessions', async () => {
    // It registered just after the end, so its row was never revoked.
    const minter = await registerMinter();
    const proof = verifyCliRefreshToken(minter.tokens.refresh);
    if (!proof.ok) throw new Error('expected a valid refresh token');
    const endedAt = proof.claims.iat - 1;
    now = (endedAt + 121) * 1000;
    const checkSessionEnd = vi.fn(async (input: { issuedAt: number }) =>
      input.issuedAt <= endedAt + 120 ? ('ended' as const) : ('live' as const)
    );
    deps.checkSessionEnd = checkSessionEnd;

    const refused = await mint(minter.tokens);

    expect(refused.response.status).toBe(401);
    expect(refused.body.code).toBe('CLI_SESSION_INACTIVE');
    expect(checkSessionEnd).toHaveBeenCalledWith({
      issuedAt: proof.claims.iat,
      userId: USER_ID,
    });
    expect(fake.sessions.get(minter.sessionId)?.revokedAt).toBeNull();
    expect(fake.tokens.size).toBe(0);
  });

  it('refuses to mint while the end of sessions cannot be read', async () => {
    const minter = await registerMinter();
    deps.checkSessionEnd = async () => 'unavailable';

    const refused = await mint(minter.tokens);

    expect(refused.response.status).toBe(503);
    expect(refused.response.headers.get('retry-after')).toBe('30');
    expect(fake.tokens.size).toBe(0);
  });

  it('refuses to mint when required MFA is not satisfied', async () => {
    const minter = await registerMinter();
    deps.readAuthUser = authUser({
      [REQUIRED_MFA_POLICY_KEY]: { required: true, verifiedAfter: 0 },
    });
    const refused = await mint(minter.tokens);
    expect(refused.response.status).toBe(403);
    expect(refused.body.code).toBe('MFA_REQUIRED');
    expect(fake.tokens.size).toBe(0);
  });

  it('asks an account with an authenticator app for a session with the step', async () => {
    const minter = await registerMinter();
    deps.readAuthUser = authUser({}, TOTP);
    const refused = await mint(minter.tokens);
    expect(refused.response.status).toBe(403);
    expect(refused.body.code).toBe('MFA_REQUIRED');
    expect(fake.tokens.size).toBe(0);

    // Without the app the login works; adding one before the exchange stops it.
    deps.readAuthUser = authUser();
    const early = await mint(minter.tokens);
    expect(early.response.status).toBe(200);
    deps.readAuthUser = authUser({}, TOTP);
    const exchange = await handleRemoteTokenExchange(
      exchangeRequest(early.body.token),
      deps
    );
    expect(exchange.status).toBe(403);
    expect((await exchange.json()).code).toBe('MFA_REQUIRED');
    const created = [...fake.sessions.values()].find(
      (session) => session.origin === 'remote'
    );
    expect(created?.revokedAt).not.toBeNull();

    const step = {
      factorId: 'factor',
      sessionId: 'browser-session',
      verifiedAt: Math.floor(now / 1000) - 3600,
    };
    const minted = await mint(cliTokens(minter.sessionId, USER_ID, step));
    expect(minted.response.status).toBe(200);
    const passed = await handleRemoteTokenExchange(
      exchangeRequest(minted.body.token),
      deps
    );
    expect(passed.status).toBe(200);
  });

  it('revokes the new session when the exchange is refused after consume', async () => {
    const minter = await registerMinter();
    const minted = await mint(minter.tokens);
    deps.readAuthUser = async () => null;

    const response = await handleRemoteTokenExchange(
      exchangeRequest(minted.body.token),
      deps
    );
    expect(response.status).toBe(503);
    const created = [...fake.sessions.values()].find(
      (session) => session.origin === 'remote'
    );
    expect(created?.revokedAt).not.toBeNull();
  });

  it('lists sessions and revokes one without touching the minter', async () => {
    const minter = await registerMinter();
    const minted = await mint(minter.tokens);
    const remote = await (
      await handleRemoteTokenExchange(exchangeRequest(minted.body.token), deps)
    ).json();

    const listed = await handleCliSessionList(
      bearer(minter.tokens.access),
      fake.store
    );
    const list = await listed.json();
    expect(listed.status).toBe(200);
    expect(list.currentSessionId).toBe(minter.sessionId);
    expect(
      list.sessions.map((session: { label: string; origin: string }) => [
        session.label,
        session.origin,
      ])
    ).toEqual([
      ['M4', 'interactive'],
      ['Macbook1 via M4', 'remote'],
    ]);

    // A remote session may not revoke its minter.
    const forbidden = await handleCliSessionRevoke(
      bearer(remote.session.access_token),
      minter.sessionId,
      fake.store
    );
    expect(forbidden.status).toBe(403);

    const revoked = await handleCliSessionRevoke(
      bearer(minter.tokens.access),
      remote.sessionId,
      fake.store
    );
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({
      revoked: true,
      sessionId: remote.sessionId,
    });
    expect(
      (
        await fake.store.refresh({
          refreshTtlSeconds: 60,
          sessionId: remote.sessionId,
          userId: USER_ID,
        })
      ).status
    ).toBe('inactive');
    expect(
      (
        await fake.store.refresh({
          refreshTtlSeconds: 60,
          sessionId: minter.sessionId,
          userId: USER_ID,
        })
      ).status
    ).toBe('active');

    // The revoked session can no longer list.
    const afterRevoke = await handleCliSessionList(
      bearer(remote.session.access_token),
      fake.store
    );
    expect(afterRevoke.status).toBe(401);

    const missing = await handleCliSessionRevoke(
      bearer(minter.tokens.access),
      'not-a-uuid',
      fake.store
    );
    expect(missing.status).toBe(404);
  });
});
