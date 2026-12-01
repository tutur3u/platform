import { createAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import {
  CLI_DRIVE_SESSION_MAX_TTL_SECONDS,
  createCliAppSession,
  createCliDriveSessionToken,
} from '@tuturuuu/auth/cli-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  canAccessFinance: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  getMetadata: vi.fn(),
  getPermissions: vi.fn(),
  listDirectory: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  resolveProvider: vi.fn(),
  resolveSessionUser: vi.fn(),
  suspended: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: mocks.createClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  isUserCurrentlySuspended: mocks.suspended,
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => null,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/server-timing', () => ({
  resolveTimedSessionUser: mocks.resolveSessionUser,
}));
vi.mock('@tuturuuu/finance-core/storage-access', () => ({
  canAccessFinanceTransactionStoragePath: mocks.canAccessFinance,
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  getWorkspaceStorageObjectMetadataForProvider: mocks.getMetadata,
  listWorkspaceStorageDirectory: mocks.listDirectory,
  resolveWorkspaceStorageProvider: mocks.resolveProvider,
  WorkspaceStorageError: class WorkspaceStorageError extends Error {
    constructor(
      message: string,
      readonly status = 500
    ) {
      super(message);
    }
  },
}));

import { GET as listGET } from '../list/route';
import { GET as statGET } from './route';

const secret = 'cli-drive-read-routes-test-secret';
const wsA = '00000000-0000-4000-8000-000000000001';
const wsB = '00000000-0000-4000-8000-000000000002';
const actor = { id: 'operator-1', email: 'operator@example.test' };

function scopedDriveToken(
  operations: ('upload' | 'list' | 'stat')[],
  workspaceId = wsA,
  expiresInSeconds = 300
) {
  return createCliDriveSessionToken(
    {
      email: actor.email,
      expiresInSeconds,
      operations,
      userId: actor.id,
      workspaceId,
    },
    { secret }
  ).token;
}

function getStat(
  path: string,
  { bearer, workspace = wsA }: { bearer?: string; workspace?: string } = {}
) {
  const headers = new Headers();
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  return statGET(
    new Request(
      `https://web.example.test/api/v1/workspaces/${workspace}/storage/stat?path=${encodeURIComponent(path)}`,
      { headers }
    ),
    { params: Promise.resolve({ wsId: workspace }) }
  );
}

function getList(
  path = '',
  { bearer, workspace = wsA }: { bearer?: string; workspace?: string } = {}
) {
  const headers = new Headers();
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  const query = path ? `?path=${encodeURIComponent(path)}` : '';
  return listGET(
    new Request(
      `https://web.example.test/api/v1/workspaces/${workspace}/storage/list${query}`,
      { headers }
    ),
    { params: Promise.resolve({ wsId: workspace }) }
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', secret);
  vi.stubEnv('STORAGE_ACCESS_AUDIT_ENABLED', 'false');
  mocks.createAdminClient.mockResolvedValue({ auth: {} });
  mocks.createClient.mockResolvedValue({ auth: {} });
  mocks.resolveSessionUser.mockResolvedValue({ user: null, authError: null });
  mocks.normalizeWorkspaceId.mockImplementation(async (id: string) => id);
  mocks.getPermissions.mockResolvedValue({
    withoutPermission: (permission: string) => permission !== 'manage_drive',
  });
  mocks.suspended.mockResolvedValue(false);
  mocks.canAccessFinance.mockResolvedValue(false);
  mocks.resolveProvider.mockResolvedValue({ provider: 'r2' });
  mocks.getMetadata.mockResolvedValue({
    contentType: 'application/pdf',
    fullPath: `${wsA}/workshops/deck.pdf`,
    path: 'workshops/deck.pdf',
    provider: 'r2',
    size: 4096,
    updatedAt: '2026-12-01T10:00:00.000Z',
  });
  mocks.listDirectory.mockResolvedValue({
    data: [{ name: 'deck.pdf', metadata: { size: 4096 } }],
    hasMore: false,
    total: 1,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('CLI Drive stat and list route enforcement', () => {
  it('refuses raw CLI sessions directly on both /storage/stat and /storage/list with 401', async () => {
    const rawCli = createCliAppSession(
      { email: actor.email, userId: actor.id },
      { secret }
    ).access.token;

    expect(
      (await getStat('workshops/deck.pdf', { bearer: rawCli })).status
    ).toBe(401);
    expect((await getList('workshops', { bearer: rawCli })).status).toBe(401);
    expect(mocks.getMetadata).not.toHaveBeenCalled();
    expect(mocks.listDirectory).not.toHaveBeenCalled();
  });

  it('accepts a workspace- and op-scoped CLI drive token on stat and list and logs an audit record', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    const statRes = await getStat('workshops/deck.pdf', {
      bearer: scopedDriveToken(['stat']),
    });
    expect(statRes.status).toBe(200);
    expect(statRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await statRes.json()).toEqual({
      data: {
        contentType: 'application/pdf',
        path: 'workshops/deck.pdf',
        provider: 'r2',
        size: 4096,
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    });

    const listRes = await getList('workshops', {
      bearer: scopedDriveToken(['list']),
    });
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toMatchObject({
      data: [{ name: 'deck.pdf' }],
      pagination: { hasMore: false, total: 1 },
    });

    expect(info).toHaveBeenCalledWith(
      '[audit] drive.cli',
      expect.objectContaining({
        actorId: actor.id,
        op: 'stat',
        outcome: 'allowed',
        path: 'workshops/deck.pdf',
        size: 4096,
        targetApp: 'drive',
        wsId: wsA,
      })
    );
    expect(info).toHaveBeenCalledWith(
      '[audit] drive.cli',
      expect.objectContaining({
        actorId: actor.id,
        op: 'list',
        outcome: 'allowed',
        path: 'workshops',
        targetApp: 'drive',
        wsId: wsA,
      })
    );
  });

  it('rejects wrong workspace and wrong operation scope with 403', async () => {
    expect(
      (
        await getStat('workshops/deck.pdf', {
          bearer: scopedDriveToken(['stat'], wsA),
          workspace: wsB,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await getStat('workshops/deck.pdf', {
          bearer: scopedDriveToken(['list'], wsA),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await getList('workshops', {
          bearer: scopedDriveToken(['stat'], wsA),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await getList('workshops', {
          bearer: scopedDriveToken(['list'], wsA),
          workspace: wsB,
        })
      ).status
    ).toBe(403);
    expect(mocks.getMetadata).not.toHaveBeenCalled();
    expect(mocks.listDirectory).not.toHaveBeenCalled();
  });

  it('rejects over-TTL tokens, missing Drive permission, and excluded/finance namespaces', async () => {
    const overTtl = createAppCoordinationToken(
      {
        expiresInSeconds: CLI_DRIVE_SESSION_MAX_TTL_SECONDS + 10,
        originApp: 'cli',
        scopes: ['drive:storage:stat'],
        targetApp: 'drive',
        userId: actor.id,
        workspaceId: wsA,
      },
      { secret }
    ).token;
    expect(
      (await getStat('workshops/deck.pdf', { bearer: overTtl })).status
    ).toBe(401);

    mocks.getPermissions.mockResolvedValueOnce({
      withoutPermission: () => true,
    });
    expect(
      (
        await getStat('workshops/deck.pdf', {
          bearer: scopedDriveToken(['stat']),
        })
      ).status
    ).toBe(403);

    for (const blocked of [
      'finance/transactions/receipt.pdf',
      'chats/abc/file.png',
      '.tuturuuu/mobile-deployment-vault/secret.json',
    ]) {
      expect(
        (await getStat(blocked, { bearer: scopedDriveToken(['stat']) })).status
      ).toBe(403);
    }

    expect(
      (await getStat('../escape.pdf', { bearer: scopedDriveToken(['stat']) }))
        .status
    ).toBe(400);
    expect(mocks.getMetadata).not.toHaveBeenCalled();
  });
});
