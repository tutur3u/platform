import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  listUsers: vi.fn(),
  listExpired: vi.fn(),
  cleanupWorkspaceAdminGrants: vi.fn(),
  deleteQaUsers: vi.fn(),
}));

vi.mock('@/lib/qa-test-users/authorization', () => ({
  requireQaOperator: mocks.access,
}));

vi.mock('@/lib/qa-test-users/deletion', () => ({
  deleteQaUsers: mocks.deleteQaUsers,
}));

vi.mock('@/lib/qa-test-users/runtime', () => ({
  createQaDeletionDeps: () => ({}),
}));

vi.mock('@/lib/qa-test-users/store', async (original) => ({
  ...(await original<typeof import('@/lib/qa-test-users/store')>()),
  createQaStore: () => ({
    listUsers: mocks.listUsers,
    listExpired: mocks.listExpired,
    cleanupWorkspaceAdminGrants: mocks.cleanupWorkspaceAdminGrants,
  }),
}));

import { QaStoreError } from '@/lib/qa-test-users/store';
import { POST } from './route';

const operator = { id: '11111111-1111-4111-8111-111111111111' };
const userId = '22222222-2222-4222-8222-222222222222';
const grantId = '44444444-4444-4444-8444-444444444444';

const cleanupReq = (body: unknown) =>
  new Request('https://tuturuuu.com/api/v1/admin/qa/test-users/cleanup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({
    ok: true,
    admin: {},
    operator,
    principal: { kind: 'staff' },
  });
  mocks.listUsers.mockResolvedValue([{ userId }]);
  mocks.listExpired.mockResolvedValue({ mode: 'run', userIds: [] });
  mocks.cleanupWorkspaceAdminGrants.mockResolvedValue({
    fenced: false,
    revokedCount: 1,
    grantIds: [grantId],
  });
  mocks.deleteQaUsers.mockResolvedValue({
    fenced: false,
    deleted: [userId],
    pending: [],
    skipped: [],
  });
});

describe('QA test users cleanup route (with workspace admin grant revocation)', () => {
  it('revokes run workspace admin grants during --run cleanup', async () => {
    const response = await POST(cleanupReq({ runId: 'abcd1234' }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      fenced: false,
      deleted: [userId],
      revokedAdminGrants: 1,
    });
    expect(mocks.cleanupWorkspaceAdminGrants).toHaveBeenCalledWith({
      runId: 'abcd1234',
      expiredOnly: false,
      actor: 'operator',
      actorUserId: operator.id,
      limit: 100,
    });
  });

  it('revokes expired workspace admin grants during --expired cleanup even when no users expired yet', async () => {
    mocks.deleteQaUsers.mockResolvedValue({
      fenced: false,
      deleted: [],
      pending: [],
      skipped: [],
    });
    const response = await POST(cleanupReq({ expired: true }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      fenced: false,
      deleted: [],
      revokedAdminGrants: 1,
    });
    expect(mocks.cleanupWorkspaceAdminGrants).toHaveBeenCalledWith({
      runId: null,
      expiredOnly: true,
      actor: 'operator',
      actorUserId: operator.id,
      limit: 100,
    });
  });

  it('stops when cleanup is fenced', async () => {
    mocks.listExpired.mockResolvedValue({ mode: 'fenced', userIds: [] });
    const response = await POST(cleanupReq({ expired: true }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      fenced: true,
      deleted: [],
      revokedAdminGrants: 0,
    });
    expect(mocks.cleanupWorkspaceAdminGrants).not.toHaveBeenCalled();
  });
});

it('continues account deletion when the grant RPC is absent from the schema cache', async () => {
  mocks.cleanupWorkspaceAdminGrants.mockRejectedValueOnce(
    new QaStoreError('Unavailable', 503, 'PGRST202')
  );
  const response = await POST(cleanupReq({ runId: 'abcd1234' }));
  expect(response.status).toBe(200);
  expect(mocks.deleteQaUsers).toHaveBeenCalled();
  await expect(response.json()).resolves.toMatchObject({
    deleted: [userId],
    revokedAdminGrants: 0,
  });
});

it('propagates a grant cleanup error other than a missing RPC', async () => {
  mocks.cleanupWorkspaceAdminGrants.mockRejectedValueOnce(
    new QaStoreError('Unavailable', 503, 'PGRST205')
  );
  const response = await POST(cleanupReq({ runId: 'abcd1234' }));
  expect(response.status).toBe(503);
  expect(mocks.deleteQaUsers).not.toHaveBeenCalled();
});
