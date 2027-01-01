import { describe, expect, it } from 'vitest';
import type { CliConfig } from './config';
import { runLogoutCommand } from './logout-command';

const SESSION_ID = '00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2027-01-01T00:00:00Z');
const seconds = (offset: number) => NOW / 1000 + offset;

function accessToken(claims: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `ttr_app_header.${payload}.signature`;
}

const registered = accessToken({ cli_session_id: SESSION_ID, sub: 'user-1' });

function createConfig(session: Partial<CliConfig['session']> = {}): CliConfig {
  return {
    baseUrl: 'https://tuturuuu.com',
    currentWorkspaceId: 'workspace-1',
    session: {
      accessToken: registered,
      expiresAt: seconds(3600),
      refreshExpiresAt: seconds(86_400),
      refreshToken: 'ttr_app_refresh',
      ...session,
    },
  };
}

type Reply = () => Response | Promise<Response>;
const json =
  (body: unknown, status = 200): Reply =>
  () =>
    new Response(JSON.stringify(body), { status });
const refreshed = (token = registered) =>
  json({
    session: {
      access_token: token,
      expires_at: seconds(28_800),
      refresh_expires_at: seconds(172_800),
      refresh_token: 'ttr_app_refresh_2',
      token_type: 'bearer',
    },
  });

async function logout(
  config: CliConfig,
  replies: Reply[],
  options: { json?: boolean; timeoutMs?: number } = {}
) {
  const events: string[] = [];
  const written: CliConfig[] = [];
  const authorizations: (string | null)[] = [];
  let out = '';
  let err = '';
  let exitCode = 0;
  const result = await runLogoutCommand(
    { config, json: options.json ?? false },
    {
      fetch: (async (input: string, init: RequestInit) => {
        events.push(`${init.method} ${new URL(input).pathname}`);
        authorizations.push(new Headers(init.headers).get('authorization'));
        expect(init.redirect).toBe('error');
        const reply = replies.shift();
        if (!reply) throw new Error('Unexpected request');
        return Promise.race([
          reply(),
          new Promise<never>((_, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason)
            );
          }),
        ]);
      }) as typeof globalThis.fetch,
      now: () => NOW,
      setExitCode: (code) => {
        exitCode = code;
      },
      stderr: { write: (chunk: string) => (err += chunk).length > 0 },
      stdout: { write: (chunk: string) => (out += chunk).length > 0 },
      timeoutMs: options.timeoutMs,
      writeConfig: async (next) => {
        events.push('write config');
        written.push(next);
      },
    }
  );
  // Every path clears the session and the selected context exactly once.
  expect(written).toEqual([{ baseUrl: 'https://tuturuuu.com' }]);
  expect(events.at(-1)).toBe('write config');
  expect(out + err).not.toContain('ttr_app_');
  return { authorizations, err, events, exitCode, out, result };
}

describe('ttr logout', () => {
  it('ends the session on the server before it clears the saved one', async () => {
    const run = await logout(createConfig(), [
      json({ revoked: true, sessionId: SESSION_ID }),
    ]);

    expect(run.events).toEqual([
      `DELETE /api/cli/sessions/${SESSION_ID}`,
      'write config',
    ]);
    expect(run.authorizations).toEqual([`Bearer ${registered}`]);
    expect(run.out).toContain('The session has ended');
    expect(run.out).toContain('can work until 2027-01-01T01:00:00Z');
    expect(run.exitCode).toBe(0);
  });

  it('refreshes an expired access token without saving the new session', async () => {
    const run = await logout(createConfig({ expiresAt: seconds(-10) }), [
      refreshed(),
      json({ revoked: true, sessionId: SESSION_ID }),
    ]);

    expect(run.events).toEqual([
      'POST /api/cli/auth/refresh',
      `DELETE /api/cli/sessions/${SESSION_ID}`,
      'write config',
    ]);
    expect(run.result.serverSession).toBe('ended');
  });

  it('registers a session without an ID so that it can be ended', async () => {
    const run = await logout(
      createConfig({ accessToken: accessToken({ sub: 'user-1' }) }),
      [refreshed(), json({ revoked: true, sessionId: SESSION_ID })]
    );

    expect(run.events[1]).toBe(`DELETE /api/cli/sessions/${SESSION_ID}`);
    expect(run.result.serverSession).toBe('ended');
  });

  it('accepts a session that was already revoked', async () => {
    const run = await logout(createConfig(), [
      json({ code: 'CLI_SESSION_INACTIVE' }, 401),
      json({ error: 'Invalid or expired refresh token' }, 401),
    ]);

    expect(run.result.serverSession).toBe('ended');
    expect(run.exitCode).toBe(0);
  });

  it.each<[string, Reply[]]>([
    [
      'the server cannot be reached',
      [() => Promise.reject(new TypeError('fetch failed'))],
    ],
    ['the server is unavailable', [json({ error: 'unavailable' }, 503)]],
    ['another answer comes back with 200', [json({ ok: true })]],
    [
      'a different session is named',
      [json({ revoked: true, sessionId: 'other' })],
    ],
    ['the session is not found', [json({ error: 'not found' }, 404)]],
    [
      'the refresh is refused',
      [json({ error: 'CLI session required' }, 401), json({}, 401)],
    ],
  ])('says that the session can still be valid when %s', async (_, replies) => {
    const run = await logout(createConfig(), replies);

    expect(run.result.serverSession).toBe('unconfirmed');
    expect(run.exitCode).toBe(5);
    expect(run.out).toBe('');
    expect(run.err).toContain('Logged out on this machine only');
    expect(run.err).toContain('until 2027-01-02T00:00:00Z');
    expect(run.err).toContain(`ttr sessions revoke ${SESSION_ID}`);
  });

  it('names the expiry time of a session refreshed on the way', async () => {
    const run = await logout(createConfig({ expiresAt: seconds(-10) }), [
      refreshed(),
      json({ error: 'unavailable' }, 503),
    ]);

    expect(run.result.serverSession).toBe('unconfirmed');
    expect(run.err).toContain('until 2027-01-03T00:00:00Z');
  });

  it('stops waiting for a server that does not answer', async () => {
    const run = await logout(createConfig(), [() => new Promise(() => {})], {
      timeoutMs: 20,
    });

    expect(run.result.serverSession).toBe('unconfirmed');
  });

  it('makes no promise about the list when the session ID is unknown', async () => {
    const run = await logout(createConfig({ accessToken: 'ttr_app_old' }), [
      json({}, 503),
    ]);

    expect(run.err).toContain('It has no session ID');
    expect(run.err).toContain('until 2027-01-02T00:00:00Z');
    expect(run.err).not.toContain('ttr sessions revoke');
    expect(run.exitCode).toBe(5);
  });

  it('clears a damaged session that only has a refresh token', async () => {
    const run = await logout(createConfig({ accessToken: undefined }), [
      refreshed(),
      json({ revoked: true, sessionId: SESSION_ID }),
    ]);

    expect(run.result.serverSession).toBe('ended');
  });

  it('asks the server before it calls a session expired', async () => {
    const past = { expiresAt: seconds(-60), refreshExpiresAt: seconds(-1) };
    const refused = await logout(createConfig(past), [json({}, 401)]);
    expect(refused.events[0]).toBe('POST /api/cli/auth/refresh');
    expect(refused.result.serverSession).toBe('expired');
    expect(refused.exitCode).toBe(0);

    const ended = await logout(createConfig(past), [
      refreshed(),
      json({ revoked: true, sessionId: SESSION_ID }),
    ]);
    expect(ended.result.serverSession).toBe('ended');
  });

  it('makes no request when no session is saved', async () => {
    const none = await logout({ baseUrl: 'https://tuturuuu.com' }, []);
    expect(none.events).toEqual(['write config']);
    expect(none.out).toContain('Not logged in');
  });

  it('prints the outcome as JSON', async () => {
    const run = await logout(
      createConfig(),
      [json({ revoked: true, sessionId: SESSION_ID })],
      { json: true }
    );

    expect(JSON.parse(run.out)).toEqual({
      accessExpiresAt: '2027-01-01T01:00:00Z',
      loggedOut: true,
      serverSession: 'ended',
      sessionExpiresAt: '2027-01-02T00:00:00Z',
      sessionId: SESSION_ID,
    });
  });
});
