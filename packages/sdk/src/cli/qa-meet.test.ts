import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeetQaGuestClient } from '../platform-qa-meet';
import { QaUsersAdminClient } from '../platform-qa-users';
import { parseMeetQaTtl } from './qa-meet';
import { runQaCommand } from './qa-users';
import { createQaSecretStore } from './qa-users-secrets';

const USER = '11111111-1111-4111-8111-111111111111';
const MEETING = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const GUEST = '44444444-4444-4444-8444-444444444444';
const RUN = 'abcd1234';
const SECRET_COOKIE = 'signed-secret-cookie-value-never-print';
const NOW = Date.parse('2026-11-29T10:00:00.000Z');

describe('ttr qa session --product meet & --guest-verified', () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ttr-qa-meet-'));
    previousHome = process.env.TUTURUUU_QA_HOME;
    process.env.TUTURUUU_QA_HOME = join(home, 'qa');
    process.exitCode = undefined;
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.TUTURUUU_QA_HOME;
    else process.env.TUTURUUU_QA_HOME = previousHome;
    process.exitCode = undefined;
    await rm(home, { recursive: true, force: true });
  });

  it('caps Meet QA session TTL at 60m', () => {
    expect(parseMeetQaTtl('60m', false)).toBe(3600);
    expect(parseMeetQaTtl('1h', false)).toBe(3600);
    expect(parseMeetQaTtl('15m', false)).toBe(900);
    expect(parseMeetQaTtl('5m', true)).toBe(300);
    expect(() => parseMeetQaTtl('61m', true)).toThrow('60m');
    expect(() => parseMeetQaTtl('2h', false)).toThrow('60m');
    expect(() => parseMeetQaTtl('10m', false)).toThrow('15m and 60m');
  });

  it('caches Meet signed-in sessions so a second call reuses them with zero extra verifications', async () => {
    const out1 = join(home, 'state1.json');
    const out2 = join(home, 'state2.json');
    const fetchMock = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.endsWith('/session')) {
        return Response.json({
          userId: USER,
          email: `qa+${RUN}-1@tutur3u.com`,
          runId: RUN,
          expiresAt: new Date(NOW + 3600_000).toISOString(),
          origin: 'https://meet.tuturuuu.com',
          cookies: [
            {
              name: 'sb-auth-token',
              value: SECRET_COOKIE,
              domain: '.tuturuuu.com',
              path: '/',
              sameSite: 'Lax',
              secure: true,
              httpOnly: true,
              maxAge: 3600,
            },
          ],
          session: {
            accessToken: 'at',
            refreshToken: 'rt',
            expiresAt: Math.floor((NOW + 3600_000) / 1000),
          },
        });
      }
      return Response.json(
        {
          runId: RUN,
          purpose: 'fleet-meet',
          expiresAt: new Date(NOW + 3600_000).toISOString(),
          runWorkspaceId: USER,
          users: [
            {
              userId: USER,
              email: `qa+${RUN}-1@tutur3u.com`,
              ordinal: 1,
              staff: false,
              tier: 'FREE',
              password: 'SyntheticPassword12345-_',
            },
          ],
          failed: [],
        },
        { status: 201 }
      );
    });
    const client = {
      qa: {
        users: new QaUsersAdminClient({
          baseUrl: 'https://tuturuuu.com',
          fetch: fetchMock as unknown as typeof fetch,
        }),
      },
      getClientOptions: (baseUrlOverride?: string) => ({
        baseUrl: baseUrlOverride ?? 'https://tuturuuu.com',
        fetch: fetchMock as unknown as typeof fetch,
      }),
    };

    const output1: string[] = [];
    await runQaCommand(
      {
        client,
        json: true,
        positionals: ['session'],
        flags: { product: 'meet', out: out1 },
      },
      {
        secrets: createQaSecretStore(),
        keychain: false,
        write: (t) => output1.push(t),
        now: () => NOW,
      }
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstSummary = JSON.parse(output1.join(''));
    expect(firstSummary.cached).toBe(false);
    expect(firstSummary.mode).toBe('member');
    expect(output1.join('')).not.toContain(SECRET_COOKIE);

    // Second invocation reuses cached session: zero extra API/Auth calls!
    const output2: string[] = [];
    await runQaCommand(
      {
        client,
        json: true,
        positionals: ['session'],
        flags: { product: 'meet', out: out2 },
      },
      {
        secrets: createQaSecretStore(),
        keychain: false,
        write: (t) => output2.push(t),
        now: () => NOW + 60_000,
      }
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondSummary = JSON.parse(output2.join(''));
    expect(secondSummary.cached).toBe(true);
    expect((await stat(out2)).mode & 0o777).toBe(0o600);
  });

  it('issues, caches, executes with cleanup-on-exit, and revokes --guest-verified sessions', async () => {
    const outPath = join(home, 'guest-state.json');
    const guestFetch = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        return Response.json({
          ok: true,
          revokedIds: [SESSION],
          revokedCount: 1,
        });
      }
      return Response.json(
        {
          sessionId: SESSION,
          runId: RUN,
          meetingId: MEETING,
          guestId: GUEST,
          displayName: 'QA B3 Guest',
          qaTag: `qa-meet-guest:${RUN}`,
          expiresAt: new Date(NOW + 1800_000).toISOString(),
          origin: 'https://meet.tuturuuu.com',
          turnstileVerified: true,
          excludeAnalytics: true,
          excludeBilling: true,
          cookies: [
            {
              name: '__Host-meet-guest',
              value: SECRET_COOKIE,
              path: '/',
              sameSite: 'Lax',
              secure: true,
              httpOnly: true,
              maxAge: 1800,
            },
          ],
        },
        { status: 201 }
      );
    });
    const usersFetch = vi.fn(async () =>
      Response.json({ fenced: false, deleted: [], pending: [], skipped: [] })
    );
    const client = {
      qa: {
        users: new QaUsersAdminClient({
          baseUrl: 'https://tuturuuu.com',
          fetch: usersFetch as unknown as typeof fetch,
        }),
      },
      getClientOptions: (baseUrlOverride?: string) => ({
        baseUrl: baseUrlOverride ?? 'https://tuturuuu.com',
        fetch: usersFetch as unknown as typeof fetch,
      }),
    };
    const meetGuestClient = new MeetQaGuestClient({
      baseUrl: 'https://meet.tuturuuu.com',
      fetch: guestFetch as unknown as typeof fetch,
    });

    const capturedEnv: Record<string, string>[] = [];
    const output: string[] = [];
    await runQaCommand(
      {
        client,
        json: true,
        positionals: ['session'],
        flags: {
          product: 'meet',
          'guest-verified': true,
          meeting: MEETING,
          ttl: '30m',
          out: outPath,
          exec: 'echo test',
        },
      },
      {
        secrets: createQaSecretStore(),
        keychain: false,
        write: (t) => output.push(t),
        now: () => NOW,
        meetGuestClient,
        execCommand: async (_cmd, env) => {
          capturedEnv.push(env);
          const stored = JSON.parse(await readFile(outPath, 'utf8'));
          expect(stored.cookies[0].name).toBe('__Host-meet-guest');
          expect(stored.cookies[0].value).toBe(SECRET_COOKIE);
          return 0;
        },
      }
    );

    expect(capturedEnv).toHaveLength(1);
    expect(capturedEnv[0]?.TUTURUUU_QA_RUN_ID).toBe(RUN);
    expect(capturedEnv[0]?.TUTURUUU_QA_SESSION_ID).toBe(SESSION);
    expect(capturedEnv[0]?.TUTURUUU_QA_TAG).toBe(`qa-meet-guest:${RUN}`);
    // POST issue + DELETE revoke on exit!
    expect(guestFetch).toHaveBeenCalledTimes(2);
    expect(guestFetch.mock.calls[1]?.[1]?.method).toBe('DELETE');
    // Local file removed on exit!
    await expect(stat(outPath)).rejects.toThrow();
    const summary = JSON.parse(output.join(''));
    expect(summary.cleanedUp).toBe(true);
    expect(summary.turnstileVerified).toBe(true);
    expect(summary.excludeAnalytics).toBe(true);
    expect(summary.excludeBilling).toBe(true);
    expect(output.join('')).not.toContain(SECRET_COOKIE);
  });

  it('issues a non-owner Meet QA admin session on an existing run and refuses --role admin without --run', async () => {
    const outPath = join(home, 'admin-state.json');
    const wsId = '55555555-5555-4555-8555-555555555555';
    const grantId = '66666666-6666-4666-8666-666666666666';
    const roleId = '77777777-7777-4777-8777-777777777777';
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith('/workspace-admin')) {
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({
          workspaceId: wsId,
          ttlSeconds: 7200,
        });
        return Response.json(
          {
            grantId,
            runId: RUN,
            workspaceId: wsId,
            userId: USER,
            email: `qa+${RUN}-2@tutur3u.com`,
            roleId,
            role: 'admin',
            grantedAt: new Date(NOW).toISOString(),
            expiresAt: new Date(NOW + 7200_000).toISOString(),
          },
          { status: 201 }
        );
      }
      if (target.endsWith('/session')) {
        return Response.json({
          userId: USER,
          email: `qa+${RUN}-2@tutur3u.com`,
          runId: RUN,
          expiresAt: new Date(NOW + 7200_000).toISOString(),
          origin: 'https://meet.tuturuuu.com',
          cookies: [
            {
              name: 'sb-auth-token',
              value: SECRET_COOKIE,
              domain: '.tuturuuu.com',
              path: '/',
              sameSite: 'Lax',
              secure: true,
              httpOnly: true,
              maxAge: 7200,
            },
          ],
          session: {
            accessToken: 'at',
            refreshToken: 'rt',
            expiresAt: Math.floor((NOW + 7200_000) / 1000),
          },
        });
      }
      return Response.json(
        {
          runId: RUN,
          purpose: 'fleet-meet',
          expiresAt: new Date(NOW + 7200_000).toISOString(),
          runWorkspaceId: wsId,
          users: [
            {
              userId: USER,
              email: `qa+${RUN}-2@tutur3u.com`,
              ordinal: 2,
              staff: false,
              tier: 'FREE',
              password: 'SyntheticPassword12345-_',
            },
          ],
          failed: [],
        },
        { status: 201 }
      );
    });
    const client = {
      qa: {
        users: new QaUsersAdminClient({
          baseUrl: 'https://tuturuuu.com',
          fetch: fetchMock as unknown as typeof fetch,
        }),
      },
      getClientOptions: (baseUrlOverride?: string) => ({
        baseUrl: baseUrlOverride ?? 'https://tuturuuu.com',
        fetch: fetchMock as unknown as typeof fetch,
      }),
    };

    await expect(
      runQaCommand(
        {
          client,
          json: true,
          positionals: ['session'],
          flags: { product: 'meet', role: 'admin', out: outPath },
        },
        {
          secrets: createQaSecretStore(),
          keychain: false,
          write: () => {},
          now: () => NOW,
        }
      )
    ).rejects.toThrow(/--run/u);

    const output: string[] = [];
    await runQaCommand(
      {
        client,
        json: true,
        positionals: ['session'],
        flags: {
          product: 'meet',
          role: 'admin',
          run: RUN,
          ttl: '2h',
          out: outPath,
        },
      },
      {
        secrets: createQaSecretStore(),
        keychain: false,
        write: (t) => output.push(t),
        now: () => NOW,
      }
    );
    const summary = JSON.parse(output.join(''));
    expect(summary).toMatchObject({
      mode: 'member',
      role: 'admin',
      runId: RUN,
      userId: USER,
      workspaceId: wsId,
      adminGrantId: grantId,
    });
    expect(output.join('')).not.toContain(SECRET_COOKIE);
  });
});
