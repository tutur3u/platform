import {
  AlreadyCanceledSubscription,
  PolarError,
} from '@tuturuuu/payment/polar/errors';
import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  rpc: vi.fn(),
  privateRpc: vi.fn(),
  billingOpen: vi.fn(),
  deleteUser: vi.fn(),
  getUserById: vi.fn(),
  deleteWorkspace: vi.fn(),
  revoke: vi.fn(),
  revokeSeat: vi.fn(),
  getExternal: vi.fn(),
  listSeats: vi.fn(),
  revokeProviderSeat: vi.fn(),
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: () => ({
    subscriptions: { revoke: f.revoke },
    customers: { getExternal: f.getExternal },
    customerSeats: { listSeats: f.listSeats, revokeSeat: f.revokeProviderSeat },
  }),
}));
vi.mock('@tuturuuu/payment-core/polar-seat-helper', () => ({
  revokeSeatFromMember: f.revokeSeat,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: f.rpc,
    auth: { admin: { deleteUser: f.deleteUser, getUserById: f.getUserById } },
    from: () => ({
      delete: () => ({ eq: f.deleteWorkspace }),
      select: () => ({
        eq: () => ({
          in: () => ({
            order: () => ({
              order: () => ({
                limit: async () => ({
                  data: [
                    {
                      product_id: 'product',
                      polar_subscription_id: 'subscription',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    }),
    schema: () => ({
      // The workspace delete runs through the private erase-and-delete RPC.
      rpc: (name: string, args: unknown) =>
        name === 'delete_workspace_erasing_mira'
          ? f.deleteWorkspace(args)
          : name === 'workspace_has_blocking_subscription'
            ? f.billingOpen(args)
            : f.privateRpc(name, args),
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { pricing_model: 'seat_based' },
              error: null,
            }),
          }),
        }),
      }),
    }),
  }),
}));
const erasure = vi.hoisted(() => ({
  withWorkspace: vi.fn(),
  prepareSubject: vi.fn(),
  record: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
}));
vi.mock('@tuturuuu/realtime/meet', () => ({
  meetClassAttendanceEnabled: () => true,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/attendance-erasure', () => ({
  withWorkspaceAttendanceErasure: (...args: unknown[]) =>
    erasure.withWorkspace(...args),
  prepareSubjectAttendanceErasure: (...args: unknown[]) =>
    erasure.prepareSubject(...args),
  recordAttendanceErasure: (...args: unknown[]) => erasure.record(...args),
  settleAttendanceErasure: (...args: unknown[]) => erasure.settle(...args),
  releaseAttendanceErasure: (...args: unknown[]) => erasure.release(...args),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (req: Request, context: unknown) => Promise<Response>) =>
    (req: Request) =>
      handler(req, {
        user: { id: 'user' },
        supabase: {
          from: () => ({
            select: () => ({
              eq: () => ({
                single: async () => ({
                  data: { email: 'user@example.test' },
                  error: null,
                }),
              }),
            }),
          }),
        },
      }),
}));

import { POST } from './route';

const row = {
  ws_id: 'workspace',
  ws_name: 'Workspace',
  ws_personal: false,
  subscription_tier: 'FREE',
  member_count: 1,
  polar_subscription_id: null,
  pricing_model: null,
};
const request = () =>
  new Request('https://example.test/delete', {
    method: 'POST',
    body: JSON.stringify({ email: 'user@example.test' }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  f.rpc.mockResolvedValue({ data: [row], error: null });
  f.deleteUser.mockResolvedValue({ error: null });
  f.getUserById.mockResolvedValue({
    data: { user: null },
    error: { status: 404, message: 'not found' },
  });
  f.deleteWorkspace.mockResolvedValue({ data: 'deleted', error: null });
  f.privateRpc.mockImplementation(async (name: string) =>
    name === 'account_deletion_blocking_workspaces'
      ? { data: [], error: null }
      : { data: 'deleted', error: null }
  );
  f.billingOpen.mockResolvedValue({ data: false, error: null });
  f.revoke.mockResolvedValue({});
  f.revokeSeat.mockResolvedValue(undefined);
  erasure.withWorkspace.mockImplementation(
    async (_wsId: unknown, remove: unknown) => {
      const removed = await (remove as () => Promise<{ error?: unknown }>)();
      if (removed?.error) throw removed.error;
    }
  );
  erasure.prepareSubject.mockResolvedValue({
    rooms: [],
    sql: { op: 'subject', userId: 'user' },
    phase: 'planned',
  });
  erasure.record.mockResolvedValue(undefined);
  erasure.settle.mockResolvedValue(undefined);
  erasure.release.mockResolvedValue(undefined);
});

it.each(['seat', 'subscription', 'workspace result', 'workspace throw'])(
  'stops account deletion when %s cleanup fails',
  async (failure) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    if (failure === 'seat') {
      f.rpc.mockResolvedValue({
        data: [{ ...row, member_count: 2 }],
        error: null,
      });
      f.revokeSeat.mockRejectedValue(new Error('seat failure'));
    } else if (failure === 'subscription') {
      f.rpc.mockResolvedValue({
        data: [{ ...row, polar_subscription_id: 'subscription' }],
        error: null,
      });
      f.revoke.mockRejectedValue(new Error('subscription failure'));
    } else if (failure === 'workspace result') {
      f.deleteWorkspace.mockResolvedValue({
        error: new Error('workspace failure'),
      });
    } else {
      f.deleteWorkspace.mockRejectedValue(new Error('workspace failure'));
    }
    const response = await POST(request() as never);
    expect(response.status).toBe(502);
    expect(f.deleteUser).not.toHaveBeenCalled();
    log.mockRestore();
  }
);

it.each([
  ['open', { data: true, error: null }, 409],
  ['unreadable', { data: null, error: { message: 'down' } }, 500],
  ['unknown', { data: null, error: null }, 500],
])(
  'deletes nothing while the billing of a workspace is %s',
  async (_state, answer, status) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    f.rpc.mockResolvedValue({
      data: [
        { ...row, polar_subscription_id: 'subscription' },
        { ...row, ws_id: 'team', ws_name: 'Team', member_count: 2 },
      ],
      error: null,
    });
    f.billingOpen.mockResolvedValue(answer);
    const response = await POST(request() as never);
    expect(response.status).toBe(status);
    if (status === 409) {
      await expect(response.json()).resolves.toMatchObject({
        code: 'ACCOUNT_DELETION_BILLING_OPEN',
        blockingWorkspaces: [{ wsName: 'Workspace', needsSupport: true }],
      });
    }
    expect(f.billingOpen.mock.calls).toEqual([[{ p_ws_id: 'workspace' }]]);
    expect(f.revoke).not.toHaveBeenCalled();
    expect(f.revokeSeat).not.toHaveBeenCalled();
    expect(f.deleteWorkspace).not.toHaveBeenCalled();
    expect(erasure.record).not.toHaveBeenCalled();
    expect(f.deleteUser).not.toHaveBeenCalled();
    log.mockRestore();
  }
);

function providerError(status: number) {
  const meta = {
    response: new Response('', { status }),
    request: new Request('https://example.test'),
    body: '',
  };
  return status === 403
    ? new AlreadyCanceledSubscription(
        { error: 'AlreadyCanceledSubscription', detail: 'already canceled' },
        meta
      )
    : new PolarError('private provider detail', meta);
}

it.each([404, 403])(
  'continues account deletion after terminal subscription status %s',
  async (status) => {
    f.rpc.mockResolvedValue({
      data: [{ ...row, polar_subscription_id: 'subscription' }],
      error: null,
    });
    f.revoke.mockRejectedValue(providerError(status));
    const response = await POST(request() as never);
    expect(response.status).toBe(200);
    expect(f.deleteWorkspace).toHaveBeenCalledOnce();
    expect(f.deleteUser).toHaveBeenCalledOnce();
  }
);

it.each([providerError(503), new TypeError('network'), new Error('timeout')])(
  'aborts account deletion before any database deletion after a provider failure',
  async (error) => {
    f.rpc.mockResolvedValue({
      data: [{ ...row, polar_subscription_id: 'subscription' }],
      error: null,
    });
    f.revoke.mockRejectedValue(error);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await POST(request() as never);
      expect(response.status).toBe(502);
      expect(f.deleteWorkspace).not.toHaveBeenCalled();
      expect(f.deleteUser).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  }
);

it.each(['missing customer', 'revoked seat', '5xx', 'network', 'timeout'])(
  'runs real seat cleanup during account deletion: %s',
  async (state) => {
    const actual = await vi.importActual<
      typeof import('@tuturuuu/payment-core/polar-seat-helper')
    >('@tuturuuu/payment-core/polar-seat-helper');
    f.revokeSeat.mockImplementation(actual.revokeSeatFromMember);
    f.rpc.mockResolvedValue({
      data: [{ ...row, member_count: 2 }],
      error: null,
    });
    f.getExternal.mockResolvedValue({ id: 'customer' });
    f.listSeats.mockResolvedValue({
      seats: [{ id: 'seat', customerId: 'customer', status: 'revoked' }],
    });
    const failure =
      state === '5xx'
        ? providerError(503)
        : state === 'network'
          ? new TypeError('network')
          : new Error('timeout');
    if (state === 'missing customer')
      f.getExternal.mockRejectedValue(providerError(404));
    const succeeds = state === 'missing customer' || state === 'revoked seat';
    if (!succeeds) f.getExternal.mockRejectedValue(failure);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await POST(request() as never);
      expect(response.status).toBe(succeeds ? 200 : 502);
      expect(f.deleteWorkspace).not.toHaveBeenCalled();
      expect(f.deleteUser).toHaveBeenCalledTimes(succeeds ? 1 : 0);
      expect(f.revokeProviderSeat).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  }
);

it('settles subject erasure only after the account is absent', async () => {
  const order: string[] = [];
  erasure.withWorkspace.mockImplementation(async (_wsId, remove) => {
    order.push('workspace');
    const removed = await (remove as () => Promise<{ error?: unknown }>)();
    if (removed?.error) throw removed.error;
  });
  erasure.prepareSubject.mockImplementation(async () => {
    order.push('prepare');
    return { rooms: [], sql: { op: 'subject', userId: 'user' } };
  });
  erasure.record.mockImplementation(async () => {
    order.push('record');
  });
  f.deleteUser.mockImplementation(async () => {
    order.push('deleteUser');
    return { error: null };
  });
  f.getUserById.mockImplementation(async () => {
    order.push('lookup');
    return {
      data: { user: null },
      error: { status: 404, message: 'not found' },
    };
  });
  erasure.settle.mockImplementation(async () => {
    order.push('settle');
  });
  const response = await POST(request() as never);
  expect(response.status).toBe(200);
  expect(order).toEqual([
    'workspace',
    'prepare',
    'record',
    'deleteUser',
    'lookup',
    'settle',
  ]);

  order.length = 0;
  f.deleteUser.mockResolvedValue({ error: new Error('denied') });
  f.getUserById.mockResolvedValue({
    data: { user: { id: 'user' } },
    error: null,
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const denied = await POST(request() as never);
  expect(denied.status).toBe(500);
  expect(erasure.release).not.toHaveBeenCalled();
  expect(erasure.settle).toHaveBeenCalledTimes(1);
  expect(order).not.toContain('settle');
  log.mockRestore();
});

it('cancels the intent only when the live account is refused', async () => {
  f.deleteUser.mockResolvedValue({
    error: { status: 422, message: 'refused' },
  });
  f.getUserById.mockResolvedValue({
    data: { user: { id: 'user' } },
    error: null,
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const denied = await POST(request() as never);
  expect(denied.status).toBe(500);
  expect(erasure.release).toHaveBeenCalledOnce();
  expect(erasure.settle).not.toHaveBeenCalled();
  log.mockRestore();
});

it('stores a workspace intent when the delete receives a plan', async () => {
  erasure.withWorkspace.mockImplementation(async (_wsId, remove) => {
    const removed = await (
      remove as (plan?: unknown) => Promise<{ error?: unknown }>
    )({
      phase: 'planned',
      rooms: [],
      sql: { op: 'workspace', wsId: 'workspace' },
    });
    if (removed?.error) throw removed.error;
  });
  const response = await POST(request() as never);
  expect(response.status).toBe(200);
  expect(f.privateRpc).toHaveBeenCalledWith(
    'delete_workspace_with_attendance_intent',
    expect.objectContaining({ p_ws_id: 'workspace' })
  );
  expect(f.deleteWorkspace).not.toHaveBeenCalled();
});

it('returns success when the account is gone and erasure settle fails', async () => {
  erasure.settle.mockRejectedValue(new Error('timeout'));
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await POST(request() as never);
  expect(response.status).toBe(200);
  expect(f.deleteUser).toHaveBeenCalledOnce();
  expect(f.getUserById).toHaveBeenCalledOnce();
  expect(erasure.settle).toHaveBeenCalledTimes(2);
  log.mockRestore();
});
