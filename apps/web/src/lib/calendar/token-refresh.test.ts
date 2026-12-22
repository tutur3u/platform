import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ google: vi.fn(), microsoft: vi.fn() }));

vi.mock('@tuturuuu/google', () => ({
  OAuth2Client: class {
    refreshAccessToken = mocks.google;
    setCredentials() {}
  },
}));
vi.mock('@tuturuuu/microsoft', () => ({
  ConfidentialClientApplication: class {
    acquireTokenByRefreshToken = mocks.microsoft;
  },
  createMsalConfig: () => ({}),
}));

import {
  type CalendarAuthToken,
  ensureValidToken,
  getWorkspaceAuthTokens,
} from './token-refresh';

const secrets = ['access-synthetic', 'refresh-synthetic', 'client-synthetic'];
const token: CalendarAuthToken = {
  access_token: 'access-synthetic',
  account_email: 'person@example.test',
  account_name: null,
  created_at: '2020-01-01T00:00:00Z',
  expires_at: '2020-01-01T00:00:00Z',
  id: 'token',
  is_active: true,
  provider: 'google',
  refresh_token: 'refresh-synthetic',
  user_id: 'user',
  ws_id: 'workspace',
};

/** An error with extra fields that logs must leave out. */
function detailedError(message: string, code: string) {
  return Object.assign(new Error(message), {
    code,
    config: { data: `refresh_token=${secrets[1]}&client_secret=${secrets[2]}` },
    details: `Failing row contains (${secrets[0]}, person@example.test)`,
  });
}

type Query = Promise<{ error: unknown }> & {
  eq: () => Query;
  order: () => Promise<{ data: null; error: unknown }>;
  select: () => Query;
};

function database(error: unknown = null) {
  const query: Query = Object.assign(Promise.resolve({ error }), {
    eq: (): Query => query,
    order: async () => ({ data: null, error }),
    select: (): Query => query,
  });
  const update = vi.fn(() => query);
  return { from: () => ({ select: () => query, update }), update };
}

describe('calendar token refresh logs', () => {
  const logged: string[] = [];

  beforeEach(() => {
    logged.length = 0;
    for (const name of ['GOOGLE', 'MICROSOFT']) {
      vi.stubEnv(`${name}_CLIENT_ID`, 'client-id');
      vi.stubEnv(`${name}_CLIENT_SECRET`, 'client-synthetic');
    }
    for (const level of ['error', 'log', 'warn'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => {
        for (const arg of args) {
          logged.push(
            arg instanceof Error
              ? `${arg.message} ${JSON.stringify(arg)}`
              : typeof arg === 'string'
                ? arg
                : JSON.stringify(arg)
          );
        }
      });
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function expectNothingPrivate() {
    expect(logged.length).toBeGreaterThan(0);
    for (const value of [...secrets, 'person@example.test']) {
      expect(logged.join('\n')).not.toContain(value);
    }
  }

  it.each(['google', 'microsoft'] as const)(
    'logs only a code when %s refuses, and still turns the token off',
    async (provider) => {
      mocks[provider].mockRejectedValue(detailedError('invalid_grant', '400'));
      const db = database();
      const result = await ensureValidToken(db, { ...token, provider });
      expect(result).toMatchObject({
        error: 'invalid_grant',
        refreshed: false,
      });
      expect(db.update).toHaveBeenCalledExactlyOnceWith({ is_active: false });
      expect(logged.join('\n')).toContain('400');
      expectNothingPrivate();
    }
  );

  it('logs only a code when saving or reading tokens fails', async () => {
    mocks.google.mockResolvedValue({
      credentials: { access_token: 'access-synthetic', expiry_date: null },
    });
    const db = database(detailedError('write refused', '23514'));
    await ensureValidToken(db, token);
    await expect(
      getWorkspaceAuthTokens(db, 'workspace', 'user')
    ).resolves.toEqual([]);
    expect(logged.filter((line) => line === '23514')).toHaveLength(2);
    expectNothingPrivate();
  });
});
