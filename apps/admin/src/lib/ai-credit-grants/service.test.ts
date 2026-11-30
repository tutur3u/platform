import { describe, expect, it, vi } from 'vitest';
import {
  getAiCreditGrantLimits,
  isUsableGrantLimits,
  toCanonicalCreditAmount,
} from './config';
import {
  checkGrantLimits,
  grantWorkspaceAiCredits,
  listWorkspaceAiCreditGrants,
  type PrivateRpcTransport,
  remainingCredits,
} from './service';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const WS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEMBER = '44444444-4444-4444-8444-444444444444';
const REQUEST = 'c0000000-0000-4000-8000-000000000001';
const BALANCE = 'b0000000-0000-4000-8000-000000000001';
const limits = { maxAmount: 1000, confirmAmount: 100 };

function grantRow(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST,
    ws_id: WS,
    user_id: null,
    balance_id: BALANCE,
    transaction_id: 'd0000000-0000-4000-8000-000000000001',
    amount: '50.0000',
    reason: 'Support credit',
    granted_by: ACTOR,
    period_end: '2026-12-01T00:00:00+00:00',
    created_at: '2026-11-30T00:00:00+00:00',
    replayed: false,
    ...overrides,
  };
}

function transport(
  result: { data: unknown; error: { code?: string } | null } = {
    data: grantRow(),
    error: null,
  }
) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, transport: { rpc } as unknown as PrivateRpcTransport };
}

const input = (overrides: Record<string, unknown> = {}) => ({
  requestId: REQUEST,
  wsId: WS,
  amount: 50,
  reason: 'Support credit',
  ...overrides,
});

describe('grantWorkspaceAiCredits', () => {
  it('grants to the workspace balance with the request id and cap', async () => {
    const { rpc, transport: t } = transport();
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input(),
      limits,
    });

    expect(rpc).toHaveBeenCalledWith('grant_workspace_ai_credits', {
      p_actor_id: ACTOR,
      p_request_id: REQUEST,
      p_ws_id: WS,
      p_amount: '50',
      p_reason: 'Support credit',
      p_max_amount: 1000,
      p_balance_id: null,
      p_user_id: null,
    });
    expect(result).toEqual({
      status: 'granted',
      grant: expect.objectContaining({ amount: 50, id: REQUEST }),
      replayed: false,
    });
  });

  it('targets a FREE-tier member balance with memberId', async () => {
    const { rpc, transport: t } = transport({
      data: grantRow({ user_id: MEMBER }),
      error: null,
    });
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input({ memberId: MEMBER }),
      limits,
    });

    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_ws_id: WS,
      p_user_id: MEMBER,
      p_balance_id: null,
    });
    expect(result.status === 'granted' && result.grant.user_id).toBe(MEMBER);
  });

  it('reports a replayed grant without treating it as new credits', async () => {
    const { transport: t } = transport({
      data: grantRow({ replayed: true }),
      error: null,
    });
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input(),
      limits,
    });
    expect(result).toMatchObject({ status: 'granted', replayed: true });
  });

  it.each([
    ['missing request id', { requestId: undefined }],
    ['zero amount', { amount: 0 }],
    ['negative amount', { amount: -5 }],
    ['sub-ledger precision', { amount: 1.00001 }],
    ['NaN amount', { amount: Number.NaN }],
    ['infinite amount', { amount: Number.POSITIVE_INFINITY }],
    ['tiny exponent amount', { amount: 1e-7 }],
    ['short reason', { reason: ' a ' }],
    ['unknown field', { extra: true }],
    ['member without workspace', { wsId: null, memberId: MEMBER }],
  ])('rejects %s before calling the database', async (_label, patch) => {
    const { rpc, transport: t } = transport();
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input(patch),
      limits,
    });
    expect(result).toEqual({ status: 'error', code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a member target combined with an exact balance', async () => {
    const { rpc, transport: t } = transport();
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input({ memberId: MEMBER }),
      limits,
      balanceId: BALANCE,
    });
    expect(result).toEqual({ status: 'error', code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('enforces the cap and the large-amount confirmation', async () => {
    const { rpc, transport: t } = transport();
    const grant = (patch: Record<string, unknown>) =>
      grantWorkspaceAiCredits({
        transport: t,
        actorId: ACTOR,
        input: input(patch),
        limits,
      });

    expect(await grant({ amount: 1001, confirmLarge: true })).toEqual({
      status: 'error',
      code: 'over_cap',
    });
    expect(await grant({ amount: 500 })).toEqual({
      status: 'error',
      code: 'confirmation_required',
    });
    expect(rpc).not.toHaveBeenCalled();

    await grant({ amount: 500, confirmLarge: true });
    await grant({ amount: 100 });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['42501', 'forbidden'],
    ['P0002', 'not_found'],
    ['40001', 'conflict'],
    ['23505', 'conflict'],
    ['55000', 'free_tier'],
    ['55006', 'paid_member'],
    ['23503', 'not_member'],
    ['22003', 'over_cap'],
    ['22023', 'invalid'],
    ['PGRST202', 'unavailable'],
    ['42883', 'unavailable'],
    ['XX000', 'failed'],
  ])('maps SQLSTATE %s to %s', async (code, expected) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { transport: t } = transport({ data: null, error: { code } });
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input(),
      limits,
    });
    expect(result).toEqual({ status: 'error', code: expected });
    error.mockRestore();
  });
});

describe('canonical amounts', () => {
  it('sends the exact decimal and admits up to 4 decimal places', async () => {
    const { rpc, transport: t } = transport();
    await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input({ amount: 1.0001 }),
      limits,
    });
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_amount: '1.0001' });
  });

  it.each([
    ['1.0001', '1.0001'],
    [' 25 ', '25'],
    ['0.5', '0.5'],
    ['1.00001', null],
    ['0', null],
    ['-1', null],
    ['1e3', null],
    ['01', null],
    ['', null],
  ])('toCanonicalCreditAmount(%j) is %j', (value, expected) => {
    expect(toCanonicalCreditAmount(value)).toBe(expected);
  });
});

describe('checkGrantLimits', () => {
  it.each([
    { maxAmount: Number.NaN, confirmAmount: 10 },
    { maxAmount: 0, confirmAmount: 10 },
    { maxAmount: Number.POSITIVE_INFINITY, confirmAmount: 10 },
    { maxAmount: 1000, confirmAmount: Number.NaN },
  ])('fails closed on unusable limits %o', async (bad) => {
    expect(checkGrantLimits(5, true, bad)).toBe('unavailable');
    const { rpc, transport: t } = transport();
    const result = await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input({ amount: 5 }),
      limits: bad,
    });
    expect(result).toEqual({ status: 'error', code: 'unavailable' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('admits amounts up to the threshold without confirmation', () => {
    expect(checkGrantLimits(100, undefined, limits)).toBeNull();
    expect(checkGrantLimits(100.0001, undefined, limits)).toBe(
      'confirmation_required'
    );
    expect(checkGrantLimits(1000, true, limits)).toBeNull();
  });
});

describe('getAiCreditGrantLimits', () => {
  it('uses the documented defaults only when unset', () => {
    expect(getAiCreditGrantLimits({})).toEqual({
      maxAmount: 100_000,
      confirmAmount: 10_000,
    });
  });

  it('reads valid settings and lowers only a default threshold to the cap', () => {
    expect(
      getAiCreditGrantLimits({
        ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '5000',
        ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT: '250.5',
      })
    ).toEqual({ maxAmount: 5000, confirmAmount: 250.5 });
    expect(
      getAiCreditGrantLimits({ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '5000' })
    ).toEqual({ maxAmount: 5000, confirmAmount: 5000 });
  });

  it.each([
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: 'nope' }],
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '-1' }],
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: 'Infinity' }],
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '5000000' }],
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '1.00001' }],
    [{ ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT: 'abc' }],
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '' }],
    [{ ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '   ' }],
    [{ ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT: '' }],
    [
      {
        ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT: '5000',
        ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT: '9000',
      },
    ],
  ])('fails closed on an explicitly invalid setting %o', async (env) => {
    const limits = getAiCreditGrantLimits(env);
    expect(isUsableGrantLimits(limits)).toBe(false);
    const { rpc, transport: t } = transport();
    expect(
      await grantWorkspaceAiCredits({
        transport: t,
        actorId: ACTOR,
        input: input({ amount: 1 }),
        limits,
      })
    ).toEqual({ status: 'error', code: 'unavailable' });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('lexical amounts', () => {
  it('accepts the typed decimal string and sends it unchanged', async () => {
    const { rpc, transport: t } = transport();
    await grantWorkspaceAiCredits({
      transport: t,
      actorId: ACTOR,
      input: input({ amount: '12.5000' }),
      limits,
    });
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_amount: '12.5000' });
  });

  it('refuses digits a float would silently drop', async () => {
    const { rpc, transport: t } = transport();
    expect(
      await grantWorkspaceAiCredits({
        transport: t,
        actorId: ACTOR,
        input: input({ amount: '1.000000000000000001' }),
        limits,
      })
    ).toEqual({ status: 'error', code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('remainingCredits', () => {
  it('matches allocated + bonus - used, as every reserve function computes', () => {
    expect(
      remainingCredits({
        total_allocated: '60000.0000',
        bonus_credits: '250.5000',
        total_used: '1200.2500',
      })
    ).toBeCloseTo(59050.25, 4);
    expect(
      remainingCredits({
        total_allocated: null,
        bonus_credits: null,
        total_used: null,
      })
    ).toBe(0);
  });
});

describe('listWorkspaceAiCreditGrants', () => {
  it('returns audit rows with numeric amounts', async () => {
    const { rpc, transport: t } = transport({
      data: [grantRow({ user_id: MEMBER })],
      error: null,
    });
    const history = await listWorkspaceAiCreditGrants(t, WS, 10);
    expect(rpc).toHaveBeenCalledWith('list_workspace_ai_credit_grants', {
      p_ws_id: WS,
      p_limit: 10,
    });
    expect(history).toEqual({
      status: 'ready',
      grants: [expect.objectContaining({ amount: 50, user_id: MEMBER })],
    });
  });

  it('reports an unapplied migration as unavailable', async () => {
    const { transport: t } = transport({
      data: null,
      error: { code: 'PGRST202' },
    });
    expect(await listWorkspaceAiCreditGrants(t, null)).toEqual({
      status: 'unavailable',
    });
  });
});
