import { describe, expect, it, vi } from 'vitest';
import { QaUsersAdminClient } from '../platform-qa-users';
import { getHelpOutput } from './help';
import { runQaCommand } from './qa-users';
import { parseQaWorkspaceAdminTtl } from './qa-workspace-admin';

const USER = '11111111-1111-4111-8111-111111111111';
const WS = '22222222-2222-4222-8222-222222222222';
const ROOT_WS = '00000000-0000-0000-0000-000000000000';
const GRANT = '33333333-3333-4333-8333-333333333333';
const ROLE = '44444444-4444-4444-8444-444444444444';
const RUN = 'abcd1234';

function makeClient(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  const fetch = vi.fn((url: string | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(url), init))
  );
  return {
    fetch,
    client: {
      qa: {
        users: new QaUsersAdminClient({
          baseUrl: 'https://tuturuuu.com',
          fetch: fetch as unknown as typeof globalThis.fetch,
        }),
      },
    },
  };
}

function captureDeps() {
  const out: string[] = [];
  return {
    out,
    deps: {
      secrets: {
        storePasswords: vi.fn(),
        removeUser: vi.fn(),
      },
      keychain: false,
      write: (text: string) => out.push(text),
      now: () => Date.parse('2026-12-01T12:00:00.000Z'),
    },
  };
}

describe('ttr qa users workspace-admin commands', () => {
  it('enforces TTL bounds of 1m..4h with default 60m', () => {
    expect(parseQaWorkspaceAdminTtl(undefined)).toBe(3600);
    expect(parseQaWorkspaceAdminTtl('60m')).toBe(3600);
    expect(parseQaWorkspaceAdminTtl('1m')).toBe(60);
    expect(parseQaWorkspaceAdminTtl('4h')).toBe(14_400);
    expect(() => parseQaWorkspaceAdminTtl('0m')).toThrow(/1m and 4h/u);
    expect(() => parseQaWorkspaceAdminTtl('241m')).toThrow(/1m and 4h/u);
    expect(() => parseQaWorkspaceAdminTtl('5h')).toThrow(/1m and 4h/u);
    expect(() => parseQaWorkspaceAdminTtl('1d')).toThrow(/--ttl/u);
  });

  it('grants a non-owner workspace admin role with default 60m TTL and refuses root workspace', async () => {
    const granted = {
      grantId: GRANT,
      runId: RUN,
      workspaceId: WS,
      userId: USER,
      email: `qa+${RUN}-2@tutur3u.com`,
      roleId: ROLE,
      role: 'admin' as const,
      grantedAt: '2026-12-01T12:00:00.000Z',
      expiresAt: '2026-12-01T13:00:00.000Z',
    };
    const { client, fetch } = makeClient(() =>
      Response.json(granted, { status: 201 })
    );
    const { out, deps } = captureDeps();

    await runQaCommand(
      {
        client,
        json: true,
        positionals: ['users', 'grant-workspace-admin', USER],
        flags: { workspace: WS },
      },
      deps
    );
    expect(JSON.parse(out.join(''))).toEqual(granted);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(
      `https://tuturuuu.com/api/v1/admin/qa/test-users/${USER}/workspace-admin`
    );
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      workspaceId: WS,
      ttlSeconds: 3600,
    });

    await expect(
      runQaCommand(
        {
          client,
          json: false,
          positionals: ['users', 'grant-workspace-admin', USER],
          flags: { workspace: ROOT_WS },
        },
        deps
      )
    ).rejects.toThrow(/root workspace/iu);
    await expect(
      runQaCommand(
        {
          client,
          json: false,
          positionals: ['users', 'grant-workspace-admin', USER],
          flags: {},
        },
        deps
      )
    ).rejects.toThrow(/--workspace/u);
  });

  it('revokes and lists QA workspace admin grants', async () => {
    const { client, fetch } = makeClient((url, init) => {
      if (init?.method === 'DELETE') {
        return Response.json({
          revokedCount: 1,
          grants: [
            {
              grantId: GRANT,
              runId: RUN,
              workspaceId: WS,
              userId: USER,
              roleId: ROLE,
              revokedAt: '2026-12-01T12:15:00.000Z',
              revokeReason: 'manual',
            },
          ],
        });
      }
      return Response.json({
        grants: [
          {
            grantId: GRANT,
            runId: RUN,
            workspaceId: WS,
            userId: USER,
            email: `qa+${RUN}-2@tutur3u.com`,
            roleId: ROLE,
            operatorUserId: '99999999-9999-4999-8999-999999999999',
            grantedAt: '2026-12-01T12:00:00.000Z',
            expiresAt: '2026-12-01T13:00:00.000Z',
            revokedAt: null,
            revokeReason: null,
            active: true,
          },
        ],
      });
    });
    const delOut = captureDeps();
    await runQaCommand(
      {
        client,
        json: false,
        positionals: ['users', 'revoke-workspace-admin', USER],
        flags: { workspace: WS },
      },
      delOut.deps
    );
    expect(delOut.out.join('')).toContain('Revoked 1');

    const listOut = captureDeps();
    await runQaCommand(
      {
        client,
        json: false,
        positionals: ['users', 'list-workspace-admin', USER],
        flags: { 'include-revoked': true },
      },
      listOut.deps
    );
    expect(listOut.out.join('')).toContain(GRANT);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]?.[0]).toContain('includeRevoked=1');
  });

  it('documents workspace-admin actions in scoped qa help', () => {
    expect(getHelpOutput('qa', 'users', 'grant-workspace-admin')).toContain(
      '--workspace <ws-id>'
    );
    expect(getHelpOutput('qa', 'users', 'revoke-workspace-admin')).toContain(
      'revoke-workspace-admin'
    );
    expect(getHelpOutput('qa')).toContain('--role <member|admin>');
  });
});
