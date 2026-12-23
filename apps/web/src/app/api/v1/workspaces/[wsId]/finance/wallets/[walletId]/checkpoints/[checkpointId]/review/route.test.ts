import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PUT } from './route';

const deps = vi.hoisted(() => ({
  authorize: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  withoutPermission: vi.fn(),
}));
vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: deps.authorize,
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: vi.fn(),
}));

const walletId = '78600000-0000-4000-8000-000000000011';
const checkpointId = '78600000-0000-4000-8000-000000000012';
const updated = '2026-11-01T12:00:00.123456+00:00';

function save(body: unknown) {
  return PUT(
    new Request('https://example.test/review', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId: 'personal', walletId, checkpointId }) }
  );
}

/** A query that ends with this result, whatever it filters. */
function query(data: unknown[] | null, error: unknown = null) {
  const builder: Record<string, unknown> = {
    eq: () => builder,
    limit: async () => ({ data, error }),
    order: () => builder,
    select: () => builder,
  };
  return builder;
}

describe('wallet checkpoint review', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    deps.withoutPermission.mockReturnValue(false);
    deps.authorize.mockResolvedValue({
      context: {
        normalizedWsId: 'normalized',
        permissions: { withoutPermission: deps.withoutPermission },
        user: { id: 'verified-actor' },
        sbAdmin: {
          from: deps.from,
          schema: () => ({ from: deps.from, rpc: deps.rpc }),
        },
      },
    });
  });

  it('uses the authenticated workspace actor and exact observation version', async () => {
    deps.rpc.mockResolvedValue({ data: { reviewed_at: updated }, error: null });
    const result = await save({ reviewed: true, expected_updated_at: updated });
    expect(result.status).toBe(200);
    expect(deps.rpc).toHaveBeenCalledWith('set_wallet_checkpoint_review', {
      _ws_id: 'normalized',
      _wallet_id: walletId,
      _checkpoint_id: checkpointId,
      _actor_id: 'verified-actor',
      _reviewed: true,
      _expected_updated_at: updated,
    });
  });

  it('rejects an actor supplied by the caller and blocks a read-only editor', async () => {
    const body = { reviewed: true, expected_updated_at: updated };
    expect((await save({ ...body, actor_id: 'forged' })).status).toBe(400);
    deps.withoutPermission.mockImplementation(
      (permission) => permission === 'update_wallets'
    );
    expect((await save(body)).status).toBe(403);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it('returns conflict for older versions and hides inaccessible checkpoints', async () => {
    const body = { reviewed: false, expected_updated_at: updated };
    deps.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PT409' } });
    deps.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await save(body)).status).toBe(409);
    expect((await save(body)).status).toBe(404);
  });

  it('answers a checkpoint the member is not shown like a missing one', async () => {
    const body = { reviewed: true, expected_updated_at: updated };
    let hiddenAmountTime = '2026-11-02T00:00:00Z';
    deps.withoutPermission.mockImplementation(
      (permission) => permission === 'view_confidential_amount'
    );
    deps.from.mockImplementation((table) =>
      query(
        table === 'wallet_transactions'
          ? [{ taken_at: hiddenAmountTime }]
          : [{ checked_at: '2026-11-01T00:00:00Z', id: checkpointId }]
      )
    );
    deps.rpc.mockResolvedValue({ data: { reviewed_at: updated }, error: null });

    const hidden = await save(body);
    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toEqual({ message: 'Checkpoint not found' });
    expect(deps.rpc).not.toHaveBeenCalled();

    hiddenAmountTime = '2026-10-31T00:00:00Z';
    expect((await save(body)).status).toBe(200);
  });

  it('saves nothing when it cannot tell whether the checkpoint is shown', async () => {
    deps.withoutPermission.mockImplementation(
      (permission) => permission === 'view_confidential_amount'
    );
    deps.from.mockReturnValue(query(null, { code: 'XX000' }));

    const result = await save({ reviewed: true, expected_updated_at: updated });
    expect(result.status).toBe(500);
    expect(deps.rpc).not.toHaveBeenCalled();
  });
});
