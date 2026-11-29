import { describe, expect, it, vi } from 'vitest';
import type { CliConfig } from './config';
import { renderSessionTable, runSessionsCommand } from './sessions-command';

const MINTER = '00000000-0000-4000-8000-000000000001';
const REMOTE = '00000000-0000-4000-8000-000000000002';

function createConfig(expiresAt = Math.floor(Date.now() / 1000) + 3600) {
  return {
    baseUrl: 'https://tuturuuu.com',
    session: {
      accessToken: 'ttr_app_access',
      expiresAt,
      refreshToken: 'ttr_app_refresh',
    },
  } satisfies CliConfig;
}

const sessions = [
  {
    createdAt: '2026-11-29T15:00:00.000Z',
    expiresAt: '2027-02-27T15:00:00.000Z',
    id: REMOTE,
    label: 'macbook1 via M4',
    lastRefreshedAt: null,
    minterSessionId: MINTER,
    origin: 'remote' as const,
    revokedAt: null,
    targetHost: 'macbook1',
  },
  {
    createdAt: '2026-11-20T15:00:00.000Z',
    expiresAt: '2027-02-18T15:00:00.000Z',
    id: MINTER,
    label: 'M4',
    lastRefreshedAt: '2026-11-29T14:00:00.000Z',
    minterSessionId: null,
    origin: 'interactive' as const,
    revokedAt: null,
    targetHost: null,
  },
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('ttr sessions', () => {
  it('lists sessions with label, origin, host and timestamps', async () => {
    const writes: string[] = [];
    const fetch = vi.fn(async () =>
      jsonResponse({ currentSessionId: MINTER, sessions })
    );

    await runSessionsCommand(
      'list',
      undefined,
      { config: createConfig(), json: false },
      {
        fetch: fetch as typeof globalThis.fetch,
        stdout: { write: (chunk: string) => writes.push(chunk) > 0 },
      }
    );

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://tuturuuu.com/api/cli/sessions');
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).get('authorization')).toBe(
      'Bearer ttr_app_access'
    );
    const output = writes.join('');
    expect(output).toContain('macbook1 via M4');
    expect(output).toMatch(/remote\s+macbook1\s+2026-11-29T15:00:00Z/u);
    expect(output).toContain(`* ${MINTER}`);
    expect(output).not.toContain('ttr_app_');
  });

  it('prints JSON with --json', async () => {
    const writes: string[] = [];
    await runSessionsCommand(
      undefined,
      undefined,
      { config: createConfig(), json: true },
      {
        fetch: (async () =>
          jsonResponse({ currentSessionId: MINTER, sessions })) as never,
        stdout: { write: (chunk: string) => writes.push(chunk) > 0 },
      }
    );
    expect(JSON.parse(writes.join(''))).toEqual({
      currentSessionId: MINTER,
      sessions,
    });
  });

  it('revokes one session by id', async () => {
    const writes: string[] = [];
    const fetch = vi.fn(async () =>
      jsonResponse({ revoked: true, sessionId: REMOTE })
    );
    await runSessionsCommand(
      'revoke',
      REMOTE,
      { config: createConfig(), json: false },
      {
        fetch: fetch as typeof globalThis.fetch,
        stdout: { write: (chunk: string) => writes.push(chunk) > 0 },
      }
    );
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://tuturuuu.com/api/cli/sessions/${REMOTE}`);
    expect(init.method).toBe('DELETE');
    expect(writes.join('')).toBe(`Revoked CLI session ${REMOTE}.\n`);
  });

  it('surfaces a refused revoke and validates the id locally', async () => {
    const fetch = vi.fn(async () =>
      jsonResponse(
        {
          code: 'CLI_SESSION_REVOKE_FORBIDDEN',
          error: 'A remote session can only revoke itself.',
        },
        403
      )
    );
    await expect(
      runSessionsCommand(
        'revoke',
        MINTER,
        { config: createConfig(), json: false },
        { fetch: fetch as typeof globalThis.fetch }
      )
    ).rejects.toThrow('A remote session can only revoke itself.');

    const unused = vi.fn();
    await expect(
      runSessionsCommand(
        'revoke',
        '../../admin',
        { config: createConfig(), json: false },
        { fetch: unused as never }
      )
    ).rejects.toThrow(/Usage/u);
    expect(unused).not.toHaveBeenCalled();
  });

  it('refreshes a nearly expired session before calling the API', async () => {
    const writeConfig = vi.fn(async () => undefined);
    const fetch = vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith('/api/cli/auth/refresh')) {
        return jsonResponse({
          session: {
            access_token: 'ttr_app_fresh',
            expires_at: Math.floor(Date.now() / 1000) + 900,
            refresh_token: 'ttr_app_fresh-refresh',
          },
        });
      }
      return jsonResponse({ currentSessionId: MINTER, sessions: [] });
    });

    await runSessionsCommand(
      'list',
      undefined,
      { config: createConfig(Math.floor(Date.now() / 1000) + 10), json: true },
      {
        fetch: fetch as typeof globalThis.fetch,
        stdout: { write: () => true },
        writeConfig,
      }
    );

    expect(writeConfig).toHaveBeenCalledOnce();
    const [, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toBe(
      'Bearer ttr_app_fresh'
    );
  });

  it('renders an empty list', () => {
    expect(renderSessionTable([], null)).toBe('No CLI sessions.\n');
  });
});
