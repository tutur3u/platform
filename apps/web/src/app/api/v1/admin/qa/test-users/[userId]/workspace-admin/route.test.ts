import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  grantWorkspaceAdmin: vi.fn(),
  revokeWorkspaceAdmin: vi.fn(),
  listWorkspaceAdminGrants: vi.fn(),
}));

vi.mock('@/lib/qa-test-users/authorization', () => ({
  requireQaOperator: mocks.access,
}));

vi.mock('@/lib/qa-test-users/store', async (original) => ({
  ...(await original<typeof import('@/lib/qa-test-users/store')>()),
  createQaStore: () => ({
    grantWorkspaceAdmin: mocks.grantWorkspaceAdmin,
    revokeWorkspaceAdmin: mocks.revokeWorkspaceAdmin,
    listWorkspaceAdminGrants: mocks.listWorkspaceAdminGrants,
  }),
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: vi.fn(async () => undefined),
}));

import { QaStoreError } from '@/lib/qa-test-users/store';
import { DELETE, GET, POST } from './route';

const operator = { id: '11111111-1111-4111-8111-111111111111' };
const userId = '22222222-2222-4222-8222-222222222222';
const workspaceId = '33333333-3333-4333-8333-333333333333';
const rootWorkspaceId = '00000000-0000-0000-0000-000000000000';
const grantId = '44444444-4444-4444-8444-444444444444';
const roleId = '55555555-5555-4555-8555-555555555555';

const params = (id: string) => ({ params: Promise.resolve({ userId: id }) });
const jsonReq = (body: unknown, method = 'POST', query = '') =>
  new Request(
    `https://tuturuuu.com/api/v1/admin/qa/test-users/${userId}/workspace-admin${query}`,
    {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({
    ok: true,
    admin: {},
    operator,
    principal: { kind: 'staff' },
  });
});

describe('QA workspace-admin grant route', () => {
  it('refuses unauthorized callers before hitting the ledger', async () => {
    mocks.access.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'Forbidden' }, { status: 403 }),
    });
    expect((await POST(jsonReq({ workspaceId }), params(userId))).status).toBe(
      403
    );
    expect(
      (await DELETE(jsonReq({ workspaceId }, 'DELETE'), params(userId))).status
    ).toBe(403);
    expect(
      (
        await GET(
          new Request(
            `https://tuturuuu.com/api/v1/admin/qa/test-users/${userId}/workspace-admin`
          ),
          params(userId)
        )
      ).status
    ).toBe(403);
    expect(mocks.grantWorkspaceAdmin).not.toHaveBeenCalled();
    expect(mocks.revokeWorkspaceAdmin).not.toHaveBeenCalled();
    expect(mocks.listWorkspaceAdminGrants).not.toHaveBeenCalled();
  });

  it('refuses the github-ci principal (staff operators only)', async () => {
    mocks.access.mockResolvedValue({
      ok: true,
      admin: {},
      operator,
      principal: {
        kind: 'github-ci',
        claims: {
          repository: 'tutur3u/platform',
          runId: '1',
          runAttempt: '1',
          sha: 'abc',
          eventName: 'workflow_dispatch',
          actor: 'bot',
        },
      },
    });
    expect((await POST(jsonReq({ workspaceId }), params(userId))).status).toBe(
      403
    );
    expect((await DELETE(jsonReq({}, 'DELETE'), params(userId))).status).toBe(
      403
    );
    expect(
      (
        await GET(
          new Request(
            `https://tuturuuu.com/api/v1/admin/qa/test-users/${userId}/workspace-admin`
          ),
          params(userId)
        )
      ).status
    ).toBe(403);
    expect(mocks.grantWorkspaceAdmin).not.toHaveBeenCalled();
  });

  it('validates userId, workspaceId, root workspace refusal, and TTL bounds (1m..4h, default 60m)', async () => {
    expect(
      (await POST(jsonReq({ workspaceId }), params('not-a-uuid'))).status
    ).toBe(400);
    expect(
      (await POST(jsonReq({ workspaceId: 'bad' }), params(userId))).status
    ).toBe(400);
    expect(
      (await POST(jsonReq({ workspaceId: rootWorkspaceId }), params(userId)))
        .status
    ).toBe(403);
    expect(
      (await POST(jsonReq({ workspaceId, ttlSeconds: 59 }), params(userId)))
        .status
    ).toBe(400);
    expect(
      (await POST(jsonReq({ workspaceId, ttlSeconds: 14_401 }), params(userId)))
        .status
    ).toBe(400);
    expect(mocks.grantWorkspaceAdmin).not.toHaveBeenCalled();
  });

  it('grants a TTL-bounded non-owner workspace admin role with default 60m TTL', async () => {
    const granted = {
      grantId,
      runId: 'abcd1234',
      workspaceId,
      userId,
      email: 'qa+abcd1234-2@tutur3u.com',
      roleId,
      role: 'admin' as const,
      grantedAt: '2026-12-01T12:00:00.000Z',
      expiresAt: '2026-12-01T13:00:00.000Z',
    };
    mocks.grantWorkspaceAdmin.mockResolvedValue(granted);

    const response = await POST(jsonReq({ workspaceId }), params(userId));
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toMatch(/no-store/u);
    await expect(response.json()).resolves.toEqual(granted);
    expect(mocks.grantWorkspaceAdmin).toHaveBeenCalledWith({
      userId,
      workspaceId,
      operatorUserId: operator.id,
      ttlSeconds: 3600,
    });
  });

  it('accepts custom TTL up to 4h and maps ledger refusals accurately', async () => {
    mocks.grantWorkspaceAdmin.mockRejectedValueOnce(
      new QaStoreError('Target must be an active QA test user', 403, '42501')
    );
    const nonQa = await POST(
      jsonReq({ workspaceId, ttlSeconds: 14_400 }),
      params(userId)
    );
    expect(nonQa.status).toBe(403);

    mocks.grantWorkspaceAdmin.mockRejectedValueOnce(
      new QaStoreError(
        'Target QA user is already the owner of this QA workspace',
        400,
        '22023'
      )
    );
    const owner = await POST(jsonReq({ workspaceId }), params(userId));
    expect(owner.status).toBe(400);

    mocks.grantWorkspaceAdmin.mockRejectedValueOnce(
      new QaStoreError('QA workspace admin grant already active', 409, '23505')
    );
    const conflict = await POST(jsonReq({ workspaceId }), params(userId));
    expect(conflict.status).toBe(409);
  });

  it('revokes active workspace admin grants via DELETE and lists grants via GET', async () => {
    mocks.revokeWorkspaceAdmin.mockResolvedValue({
      revokedCount: 1,
      grants: [
        {
          grantId,
          runId: 'abcd1234',
          workspaceId,
          userId,
          roleId,
          revokedAt: '2026-12-01T12:15:00.000Z',
          revokeReason: 'manual',
        },
      ],
    });
    const del = await DELETE(
      jsonReq({ workspaceId }, 'DELETE'),
      params(userId)
    );
    expect(del.status).toBe(200);
    await expect(del.json()).resolves.toMatchObject({ revokedCount: 1 });
    expect(mocks.revokeWorkspaceAdmin).toHaveBeenCalledWith({
      userId,
      workspaceId,
      actor: 'operator',
      actorUserId: operator.id,
      reason: 'manual',
    });

    mocks.listWorkspaceAdminGrants.mockResolvedValue([
      {
        grantId,
        runId: 'abcd1234',
        workspaceId,
        userId,
        email: 'qa+abcd1234-2@tutur3u.com',
        roleId,
        operatorUserId: operator.id,
        grantedAt: '2026-12-01T12:00:00.000Z',
        expiresAt: '2026-12-01T13:00:00.000Z',
        revokedAt: null,
        revokeReason: null,
        active: true,
      },
    ]);
    const list = await GET(
      new Request(
        `https://tuturuuu.com/api/v1/admin/qa/test-users/${userId}/workspace-admin?includeRevoked=1`
      ),
      params(userId)
    );
    expect(list.status).toBe(200);
    await expect(list.json()).resolves.toMatchObject({
      grants: [{ grantId, active: true }],
    });
    expect(mocks.listWorkspaceAdminGrants).toHaveBeenCalledWith({
      runId: null,
      userId,
      includeRevoked: true,
    });
  });
});

it.each([
  { query: '', body: '{', type: 'application/json' },
  { query: '', body: undefined, type: 'application/json' },
  { query: '', body: 'null', type: 'application/json' },
  { query: '', body: '{}', type: 'application/vnd.api+json' },
  {
    query: '?workspaceId=invalid',
    body: JSON.stringify({ workspaceId }),
    type: 'application/json',
  },
  {
    query: `?workspaceId=${grantId}`,
    body: JSON.stringify({ workspaceId }),
    type: 'application/json',
  },
  {
    query: `?workspaceId=${grantId}&workspaceId=${grantId}`,
    body: undefined,
    type: 'application/json',
  },
  { query: '', body: '{"unknown":true}', type: 'application/json' },
])(
  'rejects ambiguous or malformed revocation data %#',
  async ({ query, body, type }) => {
    const request = new Request(
      `https://tuturuuu.com/api/v1/admin/qa/test-users/${userId}/workspace-admin${query}`,
      { method: 'DELETE', body, headers: { 'content-type': type } }
    );
    expect((await DELETE(request, params(userId))).status).toBe(400);
    expect(mocks.revokeWorkspaceAdmin).not.toHaveBeenCalled();
  }
);

it('accepts a matching workspace in a JSON body and query', async () => {
  mocks.revokeWorkspaceAdmin.mockResolvedValue({ revokedCount: 0, grants: [] });
  const response = await DELETE(
    jsonReq({ workspaceId }, 'DELETE', `?workspaceId=${workspaceId}`),
    params(userId)
  );
  expect(response.status).toBe(200);
  expect(mocks.revokeWorkspaceAdmin).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceId })
  );
});

it('rejects non-JSON grants and unknown grant fields', async () => {
  const request = new Request('https://tuturuuu.com', {
    method: 'POST',
    body: JSON.stringify({ workspaceId }),
  });
  expect((await POST(request, params(userId))).status).toBe(400);
  expect(
    (await POST(jsonReq({ workspaceId, extra: true }), params(userId))).status
  ).toBe(400);
  expect(mocks.grantWorkspaceAdmin).not.toHaveBeenCalled();
});
