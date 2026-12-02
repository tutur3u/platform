import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TuturuuuUserClient } from '../platform';
import { parseArgs } from './args';
import { runQaCommand } from './qa-users';

const runId = 'abcd1234';
const userId = '11111111-2222-4333-8444-555555555555';
const workspaceId = '11111111-2222-4333-8444-666666666666';
const email = `qa+${runId}-2@tuturuuu.com`;
const expiresAt = '2026-12-01T01:00:00Z';
const now = Date.parse('2026-12-01T00:00:00Z');
const userPath = `/api/v1/admin/qa/test-users/${userId}`;
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'qa-meet-admin-'));
  vi.stubEnv('TUTURUUU_QA_HOME', join(directory, 'qa'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { force: true, recursive: true });
});

function fixture({
  grantStatus = 201,
  mintStatus = 200,
  deletion = 'deleted',
  runWorkspaceId = workspaceId as string | null,
} = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname } = new URL(String(input));
    if (pathname === userPath + '/workspace-admin')
      return Response.json(
        grantStatus === 201
          ? { grantId: 'grant-1', expiresAt }
          : { error: 'Grant refused' },
        { status: grantStatus }
      );
    if (pathname === userPath + '/session')
      return Response.json(
        {
          userId,
          email,
          runId,
          expiresAt,
          origin: 'https://meet.tuturuuu.com',
          session: { expiresAt: Date.parse(expiresAt) / 1000 },
          cookies: [
            {
              name: 'qa',
              value: 'fixture',
              httpOnly: true,
              secure: true,
              sameSite: 'Lax',
            },
          ],
        },
        { status: mintStatus }
      );
    if (pathname === userPath && init?.method === 'DELETE')
      return Response.json({ userId, outcome: deletion });
    if (pathname === '/api/v1/admin/qa/test-users/cleanup')
      return Response.json({
        deleted: [],
        pending: [],
        skipped: [],
        revokedAdminGrants: 2,
      });
    if (pathname === '/api/v1/admin/qa/test-users')
      return Response.json(
        {
          runId,
          runWorkspaceId,
          expiresAt,
          purpose: 'meet-admin-test',
          failed: [],
          users: [{ userId, email, password: 'fixture-password' }],
        },
        { status: 201 }
      );
    throw new Error(`Unexpected QA call ${pathname}`);
  });
  const client = new TuturuuuUserClient({
    accessToken: 'fixture',
    baseUrl: 'https://tuturuuu.com',
    fetch,
  });
  const deps = {
    secrets: { storePasswords: vi.fn(), removeUser: vi.fn() },
    keychain: false,
    write: vi.fn(),
    now: () => now,
  };
  const run = (positionals: string[], flags = {}) =>
    runQaCommand(
      { client, positionals, json: true, flags: { product: 'meet', ...flags } },
      deps
    );
  const session = (role: 'admin' | 'member') =>
    run(['session'], {
      role,
      run: runId,
      out: join(directory, `${role}.json`),
    });
  return { run, session, fetch, deps };
}

describe('Meet QA admin provisioning', () => {
  it.each([
    ['the run has no workspace', { runWorkspaceId: null }],
    ['the admin grant fails', { grantStatus: 403 }],
    ['session minting fails after a grant', { mintStatus: 503 }],
  ] as const)(
    'deletes the newly provisioned user when %s',
    async (_, options) => {
      const { session, fetch, deps } = fixture(options);
      await expect(session('admin')).rejects.toThrow();
      expect(
        fetch.mock.calls.filter(
          ([url, init]) =>
            String(url).endsWith(userPath) && init?.method === 'DELETE'
        )
      ).toHaveLength(1);
      expect(deps.secrets.removeUser).toHaveBeenCalledWith(
        runId,
        userId,
        email
      );
    }
  );

  it('reports the user and run when rollback remains pending', async () => {
    const { session, deps } = fixture({ mintStatus: 503, deletion: 'pending' });
    await expect(session('admin')).rejects.toThrow(
      `Check run ${runId} and clean up user ${userId}`
    );
    expect(deps.secrets.removeUser).not.toHaveBeenCalled();
  });

  it('reuses only the matching member or admin session cache', async () => {
    const { session, fetch, deps } = fixture();
    await session('member');
    await session('admin');
    await session('admin');
    await session('member');
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith('/session'))
    ).toHaveLength(2);
    expect(
      fetch.mock.calls.filter(([url]) =>
        String(url).endsWith('/workspace-admin')
      )
    ).toHaveLength(1);
    const reports = deps.write.mock.calls.map(([text]) => JSON.parse(text));
    expect(reports.map(({ role, cached }) => [role, cached])).toEqual([
      ['member', false],
      ['admin', false],
      ['admin', true],
      ['member', true],
    ]);
  });

  it('refuses admin account issuance and reports grant revocations during cleanup', async () => {
    const { run, fetch, deps } = fixture();
    await expect(run(['account', 'issue'], { role: 'admin' })).rejects.toThrow(
      'support --role member'
    );
    expect(fetch).not.toHaveBeenCalled();
    await run(['cleanup'], { run: runId });
    expect(JSON.parse(deps.write.mock.calls[0][0])).toMatchObject({
      revokedAdminGrants: 2,
    });
  });

  it('parses a boolean --include-revoked before the user ID', () => {
    const argv = [
      'qa',
      'users',
      'list-workspace-admin',
      '--include-revoked',
      userId,
    ];
    expect(parseArgs(argv)).toMatchObject({
      positionals: ['qa', 'users', 'list-workspace-admin', userId],
      flags: { 'include-revoked': true },
    });
    expect(() => parseArgs(['qa', '--include-revoked=false'])).toThrow(
      'without a value'
    );
  });
});
