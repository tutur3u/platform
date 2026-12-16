import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';
const WORKSPACE_ID = '00000000-0000-0000-0000-000000000011';
const ACTOR_ID = 'owner-id';
const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  createAdminClient: vi.fn(),
  workspaceRow: vi.fn(),
  from: vi.fn(),
  adminFrom: vi.fn(),
  billingCheck: vi.fn(),
  rpc: vi.fn(),
  revoke: vi.fn(),
  polarGet: vi.fn(),
  liveSubscriptions: vi.fn(),
  withSessionAuth: vi.fn(
    (
      handler: (
        request: NextRequest,
        context: {
          supabase: { from: ReturnType<typeof vi.fn> };
          user: { id: string };
        },
        params: { wsId: string }
      ) => unknown,
      _options?: { allowAppSessionAuth?: unknown }
    ) =>
      async (
        request: NextRequest,
        routeContext: { params: Promise<{ wsId: string }> }
      ) =>
        handler(
          request,
          { supabase: { from: mocks.from }, user: { id: ACTOR_ID } },
          await routeContext.params
        )
  ),
}));

vi.mock('next/server', async () => ({
  ...(await vi.importActual('next/server')),
  connection: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));
vi.mock('@/lib/api-auth', () => ({ withSessionAuth: mocks.withSessionAuth }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: () => ({
    subscriptions: { get: mocks.polarGet, update: mocks.revoke },
  }),
}));
vi.mock('@tuturuuu/realtime/meet', () => ({
  meetClassAttendanceEnabled: () => false,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/attendance-erasure', () => {
  throw new Error('missing migration');
});

const ownedWorkspace = {
  id: WORKSPACE_ID,
  name: 'Acme',
  creator_id: ACTOR_ID,
  personal: false,
};

async function callDelete(body?: unknown) {
  const { DELETE } = await import('./route');
  const request = new NextRequest(
    `http://localhost/api/workspaces/${WORKSPACE_ID}`,
    {
      method: 'DELETE',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }
  );
  return DELETE(request, { params: Promise.resolve({ wsId: WORKSPACE_ID }) });
}

async function callStatus() {
  const { GET } = await import('./deletion-status/route');
  return GET(
    new NextRequest(
      `http://localhost/api/workspaces/${WORKSPACE_ID}/deletion-status`
    ),
    { params: Promise.resolve({ wsId: WORKSPACE_ID }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.normalizeWorkspaceId.mockResolvedValue(WORKSPACE_ID);
  mocks.workspaceRow.mockResolvedValue({ data: ownedWorkspace, error: null });
  mocks.from.mockReturnValue({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({ maybeSingle: mocks.workspaceRow })),
    })),
  });
  mocks.rpc.mockResolvedValue({ data: 'deleted', error: null });
  mocks.revoke.mockResolvedValue({});
  mocks.polarGet.mockResolvedValue({ amount: 0, status: 'active' });
  mocks.liveSubscriptions.mockResolvedValue({ data: [], error: null });
  mocks.billingCheck.mockResolvedValue({ data: false, error: null });
  mocks.adminFrom.mockImplementation((table: string) => ({
    select: vi.fn(() => ({
      eq: vi.fn(() =>
        table === 'workspace_subscriptions'
          ? { neq: mocks.liveSubscriptions }
          : { eq: vi.fn().mockResolvedValue({ data: [], error: null }) }
      ),
    })),
    update: vi.fn(() => ({
      eq: vi.fn(() => ({ in: vi.fn().mockResolvedValue({ error: null }) })),
    })),
  }));
  mocks.createAdminClient.mockResolvedValue({
    rpc: mocks.rpc,
    from: mocks.adminFrom,
    schema: vi.fn(() => ({
      rpc: mocks.billingCheck,
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          in: vi.fn().mockResolvedValue({
            data: [{ id: 'prod_free', pricing_model: 'free', price: null }],
            error: null,
          }),
        })),
      })),
    })),
  });
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('workspace deletion', () => {
  it('uses the verified actor and exact workspace name in one transaction', async () => {
    const response = await callDelete({ confirmation: ' Acme ' });

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'delete_owned_workspace',
      {
        p_ws_id: WORKSPACE_ID,
        p_actor_id: ACTOR_ID,
        p_confirmation: 'Acme',
      }
    );
    expect(console.info).toHaveBeenCalledWith(
      '[audit] workspace.delete',
      expect.objectContaining({
        actorId: ACTOR_ID,
        outcome: 'deleted',
        workspaceId: WORKSPACE_ID,
      })
    );
  });

  it.each([
    { ...ownedWorkspace, creator_id: 'another-user' },
    { ...ownedWorkspace, personal: true },
    { ...ownedWorkspace, id: ROOT_WORKSPACE_ID },
  ])(
    'rejects deletion of %j without using service-role access',
    async (workspace) => {
      mocks.workspaceRow.mockResolvedValue({ data: workspace, error: null });
      const response = await callDelete({ confirmation: 'Acme' });
      expect(response.status).toBe(403);
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, {}, { confirmation: 'acme' }, { confirmation: 123 }])(
    'rejects an invalid name (%j)',
    async (body) => {
      expect((await callDelete(body)).status).toBe(400);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['forbidden', 403],
    ['subscription_active', 409],
    ['confirmation_mismatch', 400],
    ['not_found', 404],
  ])('surfaces a transaction refusal (%s)', async (data, status) => {
    mocks.rpc.mockResolvedValue({ data, error: null });
    const response = await callDelete({ confirmation: 'Acme' });
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ code: data });
    expect(console.info).toHaveBeenCalledWith(
      '[audit] workspace.delete',
      expect.objectContaining({ outcome: 'denied' })
    );
  });

  it('revokes the remaining Polar subscription before deleting', async () => {
    mocks.liveSubscriptions.mockResolvedValue({
      data: [{ polar_subscription_id: 'sub_free', product_id: 'prod_free' }],
      error: null,
    });
    const response = await callDelete({ confirmation: 'Acme' });
    expect(response.status).toBe(200);
    expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith({
      id: 'sub_free',
      subscriptionUpdate: {
        revoke: true,
        customerCancellationComment: 'tuturuuu:workspace-deleted',
      },
    });
    expect(mocks.revoke.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.rpc.mock.invocationCallOrder[0] ?? 0
    );
  });

  it('keeps the workspace when Polar cancellation fails', async () => {
    mocks.liveSubscriptions.mockResolvedValue({
      data: [{ polar_subscription_id: 'sub_free', product_id: 'prod_free' }],
      error: null,
    });
    mocks.revoke.mockRejectedValue(new Error('polar down'));
    const response = await callDelete({ confirmation: 'Acme' });
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      code: 'billing_cancel_failed',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('never cancels a paid subscription; the billing guard refuses first', async () => {
    mocks.billingCheck.mockResolvedValue({ data: true, error: null });
    const response = await callDelete({ confirmation: 'Acme' });
    expect(response.status).toBe(409);
    expect(mocks.liveSubscriptions).not.toHaveBeenCalled();
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['a mismatched name', { confirmation: 'Other' }, 400],
    ['a non-owner', { confirmation: 'Acme' }, 403],
  ])('never touches billing for %s', async (label, body, status) => {
    mocks.liveSubscriptions.mockResolvedValue({
      data: [{ polar_subscription_id: 'sub_free', product_id: 'prod_free' }],
      error: null,
    });
    if (label === 'a non-owner') {
      mocks.workspaceRow.mockResolvedValue({
        data: { ...ownedWorkspace, creator_id: 'another-user' },
        error: null,
      });
    }
    expect((await callDelete(body)).status).toBe(status);
    expect(mocks.polarGet).not.toHaveBeenCalled();
    expect(mocks.revoke).not.toHaveBeenCalled();
  });

  it('reports a statement timeout as a rolled-back deletion', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '57014', message: 'canceling statement' },
    });
    const response = await callDelete({ confirmation: 'Acme' });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: 'timed_out',
    });
  });

  it('reports lookup failures without attempting deletion', async () => {
    mocks.workspaceRow.mockResolvedValue({
      data: null,
      error: { code: 'XX000' },
    });
    expect((await callDelete({ confirmation: 'Acme' })).status).toBe(500);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('redacts database error details', async () => {
    mocks.rpc.mockResolvedValue({
      error: { code: '23503', message: 'secret detail', details: 'row data' },
    });
    const response = await callDelete({ confirmation: 'Acme' });
    expect(response.status).toBe(500);
    expect(console.error).toHaveBeenCalledWith('Workspace deletion failed', {
      code: '23503',
    });
    expect(await response.text()).not.toContain('secret');
  });
});

describe('workspace deletion status', () => {
  it('keeps non-owners from reading billing and protection state', async () => {
    mocks.workspaceRow.mockResolvedValue({
      data: { ...ownedWorkspace, creator_id: 'another-user' },
      error: null,
    });
    expect((await callStatus()).status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    [[], false, 'ready'],
    [[], true, 'subscription_active'],
    [[{ value: 'True' }], true, 'protected'],
  ])(
    'shows the owner the available deletion state',
    async (secrets, billingBlocked, status) => {
      mockEligibility(secrets, billingBlocked);

      const response = await callStatus();
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ status });
      expect(mocks.billingCheck).toHaveBeenCalledExactlyOnceWith(
        'workspace_has_blocking_subscription',
        { p_ws_id: WORKSPACE_ID }
      );
    }
  );

  it('fails closed when the billing check returns no decision', async () => {
    mockEligibility([], null);

    expect((await callStatus()).status).toBe(500);
  });

  function mockEligibility(
    secrets: { value: string }[],
    billingBlocked: boolean | null
  ) {
    mocks.adminFrom.mockReturnValue({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ data: secrets, error: null }),
        })),
      })),
    });
    mocks.billingCheck.mockResolvedValue({
      data: billingBlocked,
      error: null,
    });
  }
});

describe('workspace handle reservations', () => {
  async function putHandle(handle: string, current: string | null = null) {
    const update = vi.fn(() => ({
      select: () => ({
        eq: async () => ({ data: [{ id: WORKSPACE_ID }], error: null }),
      }),
    }));
    mocks.normalizeWorkspaceId.mockResolvedValue(WORKSPACE_ID);
    mocks.getPermissions.mockResolvedValue({ containsPermission: () => true });
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { id: WORKSPACE_ID, personal: false, handle: current },
      error: null,
    });
    mocks.from.mockReturnValue({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
      })),
      update,
    });
    const { PUT } = await import('./route');
    const response = await PUT(
      new NextRequest(`http://localhost/api/workspaces/${WORKSPACE_ID}`, {
        method: 'PUT',
        body: JSON.stringify({ handle, name: 'Workspace' }),
      }),
      { params: Promise.resolve({ wsId: WORKSPACE_ID }) }
    );
    return { response, update };
  }

  it.each(['meet', 'calendar', 'ai', 'media', ' media '])(
    'reserves %s',
    async (handle) => {
      const { response, update } = await putHandle(handle);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        message: 'Workspace handle is reserved',
      });
      expect(update).not.toHaveBeenCalled();
    }
  );

  it.each(['MEDIA', 'Media'])('rejects a new %s handle', async (handle) => {
    const { response, update } = await putHandle(handle);
    expect(response.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a new media handle independently of the shared reservations', async () => {
    const handles = await import('@tuturuuu/utils/workspace-handle');
    const reserved = vi
      .spyOn(handles, 'isReservedWorkspaceHandle')
      .mockReturnValue(false);
    try {
      const { response, update } = await putHandle('media');
      expect(response.status).toBe(400);
      expect(update).not.toHaveBeenCalled();
    } finally {
      reserved.mockRestore();
    }
  });

  it('preserves an existing media handle on a name edit without rewriting it', async () => {
    const { response, update } = await putHandle('media', 'media');
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ name: 'Workspace' });
  });

  it('allows a media workspace to move to a neighboring handle', async () => {
    const { response, update } = await putHandle('media-team', 'media');
    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith({
      name: 'Workspace',
      handle: 'media-team',
    });
  });
});
